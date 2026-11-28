import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { EnterpriseHostRuntime } from "../../src/lib/runtime/host-runtime";
import { ProvisioningEngine } from "../../src/lib/provisioning/provisioning-engine";
import { INDUSTRY_BLUEPRINTS } from "../../src/lib/provisioning/templates";
import { FileIdentityStorageAdapter } from "../../src/lib/identity/file-identity-storage-adapter";
import { FileWALStorageAdapter } from "../../src/lib/runtime/storage/file-wal-adapter";
import { RehydrationEngine } from "../../src/lib/runtime/rehydration";
import { generateKeyPair } from "../../src/lib/crypto/keys";
import { hashCanonical } from "../../src/lib/crypto/hasher";

describe("Econara Enterprise: Multi-Tenant Provisioning, Persistent Identity & Company Profile", () => {
  let testTempDir: string;

  before(async () => {
    testTempDir = path.join(os.tmpdir(), `econara-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(testTempDir, { recursive: true });
  });

  after(async () => {
    try {
      await fs.rm(testTempDir, { recursive: true, force: true });
    } catch {}
  });

  // ── 1. Persistent Identity Store & File Storage Adapter ──
  describe("1. Persistent Identity Store & Snapshot Durability", () => {
    it("persists actor registrations, key bindings, and role definitions across restarts", async () => {
      const companyId = "company-logistics-persist-01";
      const storageDir = path.join(testTempDir, companyId);
      const storageAdapter = new FileIdentityStorageAdapter({ storageDir });

      const walStorage = new FileWALStorageAdapter({ storageDir });
      await walStorage.init();

      const runtime1 = new ManagedCompanyRuntime(companyId, {
        storage: walStorage,
        storageDir,
      });

      // Define a custom transportation role
      const dispatcherRole = runtime1.identity.defineRole({
        roleId: "role:transport:dispatcher",
        displayName: "Autonomous Fleet Dispatcher",
        description: "Authorized to dispatch commercial motor vehicles and allocate fuel",
        inheritsFrom: [],
        permittedActions: ["logistics:dispatch", "resources:reserve"],
        maxAutonomousLimit: 25000,
      });
      assert.equal(dispatcherRole.roleId, "role:transport:dispatcher");

      // Register a human dispatcher actor
      const actorKey = generateKeyPair();
      const dispatcherActor = runtime1.identity.registerActor({
        actorId: "actor:dispatcher:marcus",
        name: "Marcus Vance (Head Dispatcher)",
        category: "human",
        assignedRoles: ["role:transport:dispatcher"],
        trustLevel: "autonomous",
        metadata: { terminal: "Chicago Central Hub", cdlNumber: "IL-99201" },
      });
      assert.equal(dispatcherActor.actorId, "actor:dispatcher:marcus");

      // Bind an active Ed25519 key
      const keyBinding = runtime1.identity.bindKey("actor:dispatcher:marcus", {
        keyId: "key-ed25519-marcus-01",
        publicKeyHex: actorKey.publicKey,
        purpose: "authorization",
        validFrom: new Date().toISOString(),
      });
      assert.equal(keyBinding.keyId, "key-ed25519-marcus-01");
      assert.equal(keyBinding.state, "active");

      // Issue and revoke a CapBAC token
      const token = runtime1.identity.issueCapBACToken(actorKey.privateKey, {
        issuerActorId: "actor:dispatcher:marcus",
        issuerKeyId: "key-ed25519-marcus-01",
        subjectActorId: "actor:dispatcher:marcus",
        audienceTenantId: companyId,
        actionPattern: "logistics:dispatch",
        constraints: { maxAmount: 10000 },
        validFrom: new Date().toISOString(),
        validUntil: new Date(Date.now() + 3600000).toISOString(),
        delegationDepth: 2,
      });
      assert.ok(token.tokenId);

      runtime1.identity.revokeToken(token.tokenId, "actor:dispatcher:marcus", "Routine key rotation");
      assert.equal(runtime1.identity.isTokenRevoked(token.tokenId), true);

      // Verify snapshot export
      const snapshot = runtime1.identity.exportSnapshot();
      assert.equal(snapshot.tenantId, companyId);
      assert.ok(snapshot.actors.some((a) => a.actorId === "actor:dispatcher:marcus"));
      assert.ok(snapshot.roles.some((r) => r.roleId === "role:transport:dispatcher"));
      assert.ok(snapshot.revokedTokens.some((t) => t.tokenId === token.tokenId));

      // Save via FileIdentityStorageAdapter
      await storageAdapter.saveSnapshot(snapshot);
      const loadedSnapshot = await storageAdapter.loadSnapshot();
      assert.ok(loadedSnapshot);
      assert.equal(loadedSnapshot.actors.length, snapshot.actors.length);

      await runtime1.close();

      // Simulate Node Restart: Rehydrate into a clean Runtime from WAL blocks
      const cleanRuntime = new ManagedCompanyRuntime(companyId);
      const rehydrationResult = await RehydrationEngine.rehydrate(cleanRuntime, walStorage);

      assert.ok(rehydrationResult.blocksReplayed > 0);
      assert.ok((rehydrationResult.identitiesRehydrated || 0) >= 2);

      // Verify Actor and Roles were deterministically reconstructed
      const restoredActor = cleanRuntime.identity.getActor("actor:dispatcher:marcus");
      assert.ok(restoredActor, "Actor must exist after WAL rehydration");
      assert.equal(restoredActor.name, "Marcus Vance (Head Dispatcher)");
      assert.deepEqual(restoredActor.assignedRoles, ["role:transport:dispatcher"]);
      assert.equal(restoredActor.keys.length, 1);
      assert.equal(restoredActor.keys[0].keyId, "key-ed25519-marcus-01");
      assert.equal(restoredActor.keys[0].publicKeyHex, actorKey.publicKey);

      // Verify Role was reconstructed in role graph
      const restoredRole = cleanRuntime.identity.roleGraph.getRole("role:transport:dispatcher");
      assert.ok(restoredRole, "Role must exist after WAL rehydration");
      assert.equal(restoredRole.maxAutonomousLimit, 25000);

      // Verify action permission evaluation
      assert.equal(cleanRuntime.identity.isActionPermitted("actor:dispatcher:marcus", "logistics:dispatch"), true);
      assert.equal(cleanRuntime.identity.isActionPermitted("actor:dispatcher:marcus", "financial:wire"), false);

      // Verify token revocation was reconstructed
      assert.equal(cleanRuntime.identity.isTokenRevoked(token.tokenId), true);

      await walStorage.close();
    });
  });

  // ── 2. Company Profile & Regulatory Metadata ──
  describe("2. Company Profile & Regulatory Metadata Substrate", () => {
    it("manages corporate profile, USDOT/MC identifiers, and insurance certificates with RFC 8785 canonical hash", () => {
      const companyId = "company-atlas-freight-test";
      const runtime = new ManagedCompanyRuntime(companyId);

      // Verify initial profile defaults
      const initialProfile = runtime.profile.getProfile();
      assert.equal(initialProfile.companyId, companyId);
      assert.ok(initialProfile.canonicalHash, "Must compute RFC 8785 canonical hash on creation");

      // Update legal details & transportation regulatory identifiers
      const updatedProfile = runtime.profile.updateProfile({
        legalName: "Atlas Freight Express Inc.",
        tradingName: "Atlas Freight",
        organizationType: "corporation",
        industry: "transportation_and_logistics",
        description: "Premier multimodal freight carrier and intermodal logistics network.",
        regulatoryIdentifiers: {
          dotNumber: "3892812",
          mcNumber: "1429810",
          scacCode: "ATLF",
          ein: "12-3456789",
          fmcsaSafetyRating: "Satisfactory",
        },
        addresses: [
          {
            id: "addr-hq-1",
            type: "headquarters",
            street1: "100 Freight Way",
            city: "Wilmington",
            stateOrProvince: "DE",
            postalCode: "19801",
            country: "USA",
            isPrimary: true,
          },
        ],
        contacts: {
          primaryEmail: "dispatch@atlasfreight.internal",
          dispatchPhone: "+1-800-555-0199",
        },
      });

      assert.equal(updatedProfile.legalName, "Atlas Freight Express Inc.");
      assert.equal(updatedProfile.regulatoryIdentifiers.dotNumber, "3892812");
      assert.equal(updatedProfile.regulatoryIdentifiers.mcNumber, "1429810");
      assert.equal(updatedProfile.regulatoryIdentifiers.scacCode, "ATLF");
      assert.equal(updatedProfile.regulatoryIdentifiers.fmcsaSafetyRating, "Satisfactory");
      assert.notEqual(updatedProfile.canonicalHash, initialProfile.canonicalHash, "Hash must change when profile changes");

      // Verify setRegulatoryIdentifier helper
      runtime.profile.setRegulatoryIdentifier("dunsNumber", "98-765-4321");
      const profileWithDuns = runtime.profile.getProfile();
      assert.equal(profileWithDuns.regulatoryIdentifiers.dunsNumber, "98-765-4321");

      // Add Insurance Certificates
      const autoPolicy = runtime.profile.addCertificate({
        type: "liability_insurance",
        name: "Commercial Motor Vehicle Liability ($1M Policy)",
        issuer: "Great West Casualty Company",
        certificateNumber: "GWC-AUTO-2026-9921",
        coverageAmount: 1000000,
        currency: "USD",
        validFrom: "2026-01-01T00:00:00Z",
        validUntil: "2027-01-01T00:00:00Z",
        status: "active",
      });
      assert.ok(autoPolicy.id.startsWith("cert-"));
      assert.equal(autoPolicy.coverageAmount, 1000000);

      const cargoPolicy = runtime.profile.addCertificate({
        type: "cargo_insurance",
        name: "Motor Truck Cargo Carrier Policy ($250k Policy)",
        issuer: "Travelers Marine Underwriters",
        certificateNumber: "TRV-CARGO-7782",
        coverageAmount: 250000,
        currency: "USD",
        validFrom: "2026-01-01T00:00:00Z",
        validUntil: "2027-01-01T00:00:00Z",
        status: "active",
      });
      assert.equal(runtime.profile.getProfile().certificates.length, 2);

      // Update certificate status
      runtime.profile.updateCertificate(autoPolicy.id, {
        status: "pending_verification",
      });
      const certUpdated = runtime.profile.getProfile().certificates.find((c) => c.id === autoPolicy.id);
      assert.equal(certUpdated?.status, "pending_verification");

      // Remove certificate
      const removed = runtime.profile.removeCertificate(cargoPolicy.id);
      assert.equal(removed, true);
      assert.equal(runtime.profile.getProfile().certificates.length, 1);

      // Upgrade Billing Plan
      runtime.profile.updateBillingPlan("enterprise");
      const enterpriseProfile = runtime.profile.getProfile();
      assert.equal(enterpriseProfile.billing.planId, "enterprise");
      assert.equal(enterpriseProfile.billing.monthlyPrice, 2499);
      assert.equal(enterpriseProfile.billing.limits.maxMonthlyOperations, 500000);
      assert.equal(enterpriseProfile.billing.limits.dedicatedEscrowSupported, true);

      // Verify that all profile mutations are recorded in the ledger
      const entries = runtime.ledger.getEntries();
      const profileEvents = entries.filter((e) =>
        [
          "COMPANY_PROFILE_UPDATED",
          "CERTIFICATE_ADDED",
          "CERTIFICATE_UPDATED",
          "CERTIFICATE_REMOVED",
          "BILLING_PLAN_UPDATED",
        ].includes(e.type)
      );
      assert.ok(profileEvents.length >= 5, "All profile mutations must append durable ledger blocks");
    });
  });

  // ── 3. Multi-Tenant Provisioning Engine (Transportation Blueprint) ──
  describe("3. Multi-Tenant Provisioning Engine & Industry Blueprints", () => {
    it("provisions an autonomous transportation carrier with resources, roles, root key, and CapBAC token", async () => {
      const hostRuntime = new EnterpriseHostRuntime();
      const provisioning = new ProvisioningEngine(hostRuntime);

      const request = {
        companyId: "atlas-freight-carrier",
        companyName: "Atlas Freight Express LLC",
        tradingName: "Atlas Express",
        industry: "transportation_and_logistics",
        blueprintId: "transportation",
        billingPlan: "enterprise" as const,
        regulatoryIdentifiers: {
          dotNumber: "3921820",
          mcNumber: "1488219",
          scacCode: "ATLE",
          ein: "45-9876543",
          fmcsaSafetyRating: "Satisfactory" as const,
        },
        founder: {
          name: "Sovereign Executive Founder",
          email: "founder@atlasexpress.internal",
        },
      };

      const result = await provisioning.provisionTenant(request);

      assert.equal(result.companyId, "atlas-freight-carrier");
      assert.equal(result.companyName, "Atlas Freight Express LLC");
      assert.equal(result.blueprintUsed, INDUSTRY_BLUEPRINTS.transportation.name);
      assert.ok(result.founderActorId.includes("atlas-freight-carrier"));
      assert.ok(result.founderPublicKeyHex);
      assert.ok(result.founderPrivateKeyHex);
      assert.ok(result.rootCapBACToken);
      assert.ok(result.workspaceId);

      // Verify Tenant was mounted in host runtime
      const tenantRuntime = hostRuntime.requireTenant("atlas-freight-carrier");
      assert.ok(tenantRuntime);

      // Verify Profile was configured with FMCSA USDOT & MC numbers
      const profile = tenantRuntime.profile.getProfile();
      assert.equal(profile.regulatoryIdentifiers.dotNumber, "3921820");
      assert.equal(profile.regulatoryIdentifiers.mcNumber, "1488219");
      assert.equal(profile.regulatoryIdentifiers.scacCode, "ATLE");
      assert.equal(profile.billing.planId, "enterprise");
      assert.ok(profile.certificates.length > 0, "Blueprint certificates should be auto-seeded");

      // Verify Transportation Dynamic Resources were seeded
      const resources = tenantRuntime.worldModel.listResources();
      const truckResource = resources.find((r) => r.id === "fleet-trucks-class8");
      assert.ok(truckResource, "Class 8 trucks must be provisioned");
      assert.equal(truckResource.totalCapacity, 50);
      assert.equal(truckResource.availableCapacity, 50);
      assert.equal(truckResource.unit, "trucks");

      const driverHours = resources.find((r) => r.id === "driver-hours-weekly");
      assert.ok(driverHours, "Driver hours must be provisioned");
      assert.equal(driverHours.totalCapacity, 3400);

      const fuelReserve = resources.find((r) => r.id === "fuel-diesel-gallons");
      assert.ok(fuelReserve, "Fuel reserve must be provisioned");
      assert.equal(fuelReserve.totalCapacity, 10000);

      const cashResource = resources.find((r) => r.id === "operating-cash-usd");
      assert.ok(cashResource, "Operating cash must be provisioned");
      assert.equal(cashResource.totalCapacity, 500000);

      // Verify Mathematical Invariant Conservation Law across all provisioned resources
      tenantRuntime.worldModel.checkInvariants();

      // Verify Transportation Roles were defined
      assert.ok(tenantRuntime.identity.roleGraph.getRole("role:transport:dispatch_director"));
      assert.ok(tenantRuntime.identity.roleGraph.getRole("role:transport:compliance_officer"));
      assert.ok(tenantRuntime.identity.roleGraph.getRole("role:transport:driver_operator"));

      // Verify Founder Actor was registered with Board Member role & Bound Key
      const founderActor = tenantRuntime.identity.getActor(result.founderActorId);
      assert.ok(founderActor);
      assert.deepEqual(founderActor.assignedRoles, ["role:executive:board_member"]);
      assert.equal(founderActor.keys.length, 1);
      assert.equal(founderActor.keys[0].publicKeyHex, result.founderPublicKeyHex);

      // Verify Root CapBAC Token is cryptographically verifiable
      const parsedToken = JSON.parse(result.rootCapBACToken);
      const verifyResult = tenantRuntime.identity.verifyCapBACToken(parsedToken, "logistics:dispatch");
      assert.equal(verifyResult.isValid, true);

      // Verify Default Primary Workspace & Mission Control were created
      const workspaces = tenantRuntime.hierarchy.listWorkspaces();
      assert.ok(workspaces.some((w) => w.slug === "operations"));

      const projects = tenantRuntime.hierarchy.listProjects();
      assert.ok(projects.some((p) => p.slug === "mission-control"));

      // Verify Ledger contains genesis and TENANT_PROVISIONED
      const ledgerEntries = tenantRuntime.ledger.getEntries();
      assert.ok(ledgerEntries.some((e) => e.type === "TENANT_PROVISIONED"));
      assert.equal(tenantRuntime.ledger.verifyIntegrity().isValid, true);

      await hostRuntime.close();
    });

    it("rejects duplicate companyId registration cleanly", async () => {
      const hostRuntime = new EnterpriseHostRuntime();
      const provisioning = new ProvisioningEngine(hostRuntime);

      const req = {
        companyId: "duplicate-carrier",
        companyName: "Duplicate Carrier Inc.",
        industry: "transportation_and_logistics",
        founder: { name: "Founder", email: "founder@test.com" },
      };

      await provisioning.provisionTenant(req);

      await assert.rejects(
        async () => {
          await provisioning.provisionTenant(req);
        },
        /Tenant 'duplicate-carrier' is already registered/
      );

      await hostRuntime.close();
    });
  });
});
