import { before, describe, it, beforeEach } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  AppDefinition,
  AppDefinitionInput,
  AppDefinitionInputSchema,
  AppDefinitionSchema,
} from "../../src/lib/apps/types";
import {
  AppRegistry,
  AppNotFoundError,
  AppConflictError,
  AppDisabledError,
  UnauthorizedCapabilityError,
} from "../../src/lib/apps/app-registry";
import { CapBACTokenError } from "../../src/lib/apps/errors";
import { createEconaraAppContext } from "../../src/lib/apps/sdk";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { runtimeService } from "../../src/lib/runtime-service";
import { GET as getAppsRoute, POST as postAppsRoute } from "../../src/app/api/apps/route";
import { GET as getAppByIdRoute, DELETE as deleteAppByIdRoute } from "../../src/app/api/apps/[id]/route";
import { POST as postToggleAppRoute } from "../../src/app/api/apps/[id]/toggle/route";
import AppPluginContainer, { PluginErrorBoundary } from "../fixtures/reference-apps/AppPluginContainer";
import ByocAppChannel from "../fixtures/reference-apps/ByocAppChannel";
import { PRESET_ACTORS } from "../helpers/actors";
import { CapBACAuthProvider } from "../../src/context/CapBACAuthContext";
import { checkFootprintDisjoint, assertFootprintDisjoint } from "../../src/lib/runtime/state-footprint";
import type { HierarchyScope, Project } from "../../src/lib/hierarchy/types";
import type { CapBACAuthorityToken } from "../../src/lib/identity/types";

describe("Phase 4: Third-Party BYOC App Plugin Container & Embedding Runtime", () => {
  // ─────────────────────────────────────────────────────────────
  // Section 1: App Manifest Schema & Zod Validation
  // ─────────────────────────────────────────────────────────────
  describe("Section 1: App Manifest Schema & Zod Validation", () => {
    it("T1.1: successfully validates a complete, conformant AppDefinitionInput", () => {
      const input: AppDefinitionInput = {
        id: "app_logistics_hub",
        name: "Autonomous Logistics Hub",
        version: "1.2.0",
        author: "Atlas Freight Protocols",
        icon: "🚢",
        description: "Bilateral container chartering and freight fulfillment runtime.",
        targetScope: "project",
        requiredRoles: ["role:logistics:dispatcher", "role:admin"],
        requiredCapabilities: ["fleet:dispatch_vessel", "route_optimization_dispatch"],
        componentSource: "FleetDispatchPlugin",
        status: "installed",
        metadata: { category: "maritime", tier: "enterprise" },
      };

      const validated = AppDefinitionInputSchema.parse(input);
      assert.equal(validated.id, "app_logistics_hub");
      assert.equal(validated.name, "Autonomous Logistics Hub");
      assert.equal(validated.version, "1.2.0");
      assert.equal(validated.targetScope, "project");
      assert.equal(validated.status, "installed");
      assert.deepEqual(validated.requiredRoles, ["role:logistics:dispatcher", "role:admin"]);
    });

    it("T1.2: rejects invalid manifest payloads with Zod validation errors", () => {
      // Missing required name
      assert.throws(
        () => {
          AppDefinitionInputSchema.parse({
            id: "app_invalid_1",
            author: "Vendor",
            targetScope: "project",
            componentSource: "MyComponent",
          });
        },
        (err: any) => err.name === "ZodError"
      );

      // Invalid targetScope
      assert.throws(
        () => {
          AppDefinitionInputSchema.parse({
            id: "app_invalid_2",
            name: "Invalid App",
            author: "Vendor",
            targetScope: "cluster", // invalid scope
            componentSource: "MyComponent",
          });
        },
        (err: any) => err.name === "ZodError"
      );

      // Invalid ID format with spaces
      assert.throws(
        () => {
          AppDefinitionInputSchema.parse({
            id: "app invalid with spaces",
            name: "Invalid ID App",
            author: "Vendor",
            targetScope: "workspace",
            componentSource: "MyComponent",
          });
        },
        (err: any) => err.name === "ZodError"
      );
    });

    it("T1.3: enforces semver formatting and applies schema defaults", () => {
      // Invalid semver
      assert.throws(
        () => {
          AppDefinitionInputSchema.parse({
            id: "app_bad_version",
            name: "Bad Version App",
            author: "Vendor",
            targetScope: "company",
            componentSource: "Code",
            version: "v1-alpha", // does not match semver
          });
        },
        (err: any) => err.name === "ZodError"
      );

      // Applies defaults: version="1.0.0", status="installed", icon="⚡"
      const minimal = AppDefinitionInputSchema.parse({
        id: "app_minimal",
        name: "Minimal App",
        author: "Dev",
        targetScope: "workspace",
        componentSource: "MinimalBundle",
      });

      assert.equal(minimal.version, "1.0.0");
      assert.equal(minimal.status, "installed");
      assert.equal(minimal.icon, "⚡");
      assert.deepEqual(minimal.requiredRoles, []);
      assert.deepEqual(minimal.requiredCapabilities, []);
    });

    it("T1.4: validates complete AppDefinitionSchema with integrityHash and timestamps", () => {
      const fullApp: AppDefinition = {
        id: "app_audit_pro",
        name: "Audit Pro",
        version: "2.0.0",
        author: "Compliance Corp",
        icon: "📋",
        description: "Cryptographic audit inspector.",
        targetScope: "company",
        requiredRoles: ["role:audit:internal_auditor"],
        requiredCapabilities: ["audit:verify_chain"],
        componentSource: "AuditProComponent",
        status: "active",
        integrityHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const parsed = AppDefinitionSchema.parse(fullApp);
      assert.equal(parsed.id, "app_audit_pro");
      assert.equal(parsed.integrityHash.length, 64);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Section 2: App Registry Lifecycle & CryptographicLedger Anchoring
  // ─────────────────────────────────────────────────────────────
  describe("Section 2: App Registry Lifecycle & CryptographicLedger Anchoring", () => {
    let ledger: CryptographicLedger;
    let registry: AppRegistry;

    beforeEach(() => {
      ledger = new CryptographicLedger({
        genesisPayload: { message: "App Registry Test Genesis" },
      });
      registry = new AppRegistry({ ledger });
    });

    it("T2.1: install calculates SHA-256 integrity hash and appends APP_INSTALLED block to ledger", () => {
      const app = registry.install({
        id: "app_energy_grid",
        name: "Clean Energy Grid Dispatch",
        version: "1.0.0",
        author: "HelioGrid Energy",
        icon: "☀️",
        description: "Renewable energy capacity scheduler.",
        targetScope: "project",
        requiredRoles: ["role:trader"],
        requiredCapabilities: ["trading:submit_order"],
        componentSource: "EnergyGridPluginSource",
      });

      assert.ok(app.integrityHash);
      assert.equal(app.integrityHash.length, 64);
      assert.equal(app.status, "installed");

      const entries = ledger.getEntries();
      const lastEntry = entries[entries.length - 1];
      assert.equal(lastEntry.type, "APP_INSTALLED");
      assert.equal(lastEntry.payload.appId, "app_energy_grid");
      assert.equal(lastEntry.payload.integrityHash, app.integrityHash);
    });

    it("T2.2: verifies ledger block sequence, hash linkage, and cryptographic tamper detection", () => {
      registry.install({
        id: "app_seq_test",
        name: "Sequence Test App",
        author: "Atlas",
        targetScope: "workspace",
        componentSource: "SourceA",
      });

      const entries = ledger.getEntries();
      assert.equal(entries.length, 2); // Genesis + 1
      assert.equal(entries[1].sequence, 1);
      assert.equal(entries[1].previousHash, entries[0].hash);

      const verification = ledger.verifyIntegrity();
      assert.equal(verification.isValid, true);
    });

    it("T2.3: enable and disable toggle app status and append APP_ENABLED and APP_DISABLED blocks", () => {
      registry.install({
        id: "app_toggle_test",
        name: "Toggle Test",
        author: "Atlas",
        targetScope: "project",
        componentSource: "ToggleSource",
      });

      // Enable
      const active = registry.enable("app_toggle_test");
      assert.equal(active.status, "active");

      let entries = ledger.getEntries();
      assert.equal(entries[entries.length - 1].type, "APP_ENABLED");
      assert.equal(entries[entries.length - 1].payload.status, "active");

      // Disable
      const disabled = registry.disable("app_toggle_test");
      assert.equal(disabled.status, "disabled");

      entries = ledger.getEntries();
      assert.equal(entries[entries.length - 1].type, "APP_DISABLED");
      assert.equal(entries[entries.length - 1].payload.status, "disabled");

      // Toggle back to active
      const toggled = registry.toggle("app_toggle_test");
      assert.equal(toggled.status, "active");
    });

    it("T2.4: uninstall removes app and appends APP_UNINSTALLED block", () => {
      registry.install({
        id: "app_uninstall_test",
        name: "Uninstall App",
        author: "Atlas",
        targetScope: "company",
        componentSource: "UninstallSource",
      });

      assert.ok(registry.get("app_uninstall_test"));
      const result = registry.uninstall("app_uninstall_test");
      assert.equal(result, true);
      assert.equal(registry.get("app_uninstall_test"), undefined);

      const entries = ledger.getEntries();
      assert.equal(entries[entries.length - 1].type, "APP_UNINSTALLED");
      assert.equal(entries[entries.length - 1].payload.appId, "app_uninstall_test");

      // Subsequent uninstall throws AppNotFoundError
      assert.throws(
        () => registry.uninstall("app_uninstall_test"),
        (err: any) => err instanceof AppNotFoundError
      );
    });

    it("T2.5: list supports filtering by targetScope and status", () => {
      registry.install({
        id: "app_scope_company",
        name: "Company App",
        author: "Atlas",
        targetScope: "company",
        componentSource: "Source",
        status: "installed",
      });
      registry.install({
        id: "app_scope_project",
        name: "Project App",
        author: "Atlas",
        targetScope: "project",
        componentSource: "Source",
        status: "active",
      });

      const companyApps = registry.list({ scope: "company" });
      assert.equal(companyApps.length, 1);
      assert.equal(companyApps[0].id, "app_scope_company");

      const activeApps = registry.list({ status: "active" });
      assert.equal(activeApps.length, 1);
      assert.equal(activeApps[0].id, "app_scope_project");
    });

    it("T2.6: rejects duplicate registration for the same app ID with AppConflictError", () => {
      registry.install({
        id: "app_duplicate_id",
        name: "App First",
        author: "Vendor",
        targetScope: "workspace",
        componentSource: "Source",
      });

      assert.throws(
        () => {
          registry.install({
            id: "app_duplicate_id",
            name: "App Second",
            author: "Vendor",
            targetScope: "workspace",
            componentSource: "Source",
          });
        },
        (err: any) => err instanceof AppConflictError
      );
    });

    it("T2.7: ledger.verifyIntegrity() evaluates to isValid: true across full lifecycle", () => {
      registry.install({ id: "app_life_1", name: "Life 1", author: "Author A", targetScope: "project", componentSource: "Source A" });
      registry.enable("app_life_1");
      registry.install({ id: "app_life_2", name: "Life 2", author: "Author B", targetScope: "workspace", componentSource: "Source B" });
      registry.disable("app_life_1");
      registry.uninstall("app_life_2");

      const check = ledger.verifyIntegrity();
      assert.equal(check.isValid, true);
      assert.equal(check.corruptedIndex, undefined);
    });

    it("T2.8: a fresh application registry reports no installed apps", () => {
      assert.deepEqual(registry.list(), []);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Section 3: App Ecosystem API Route Handlers
  // ─────────────────────────────────────────────────────────────
  describe("Section 3: App Ecosystem API Route Handlers", () => {
    it("T3.1: GET /api/apps returns 200 OK with installed apps list and supports scope filtering", async () => {
      const request = new Request("http://localhost:3000/api/apps?scope=project", {
        method: "GET",
      });

      const response = await getAppsRoute(request);
      assert.equal(response.status, 200);

      const data = await response.json();
      assert.equal(data.success, true);
      assert.ok(Array.isArray(data.apps));
      for (const app of data.apps) {
        assert.equal(app.targetScope, "project");
      }
    });

    it("T3.2: POST /api/apps validates payload, registers app, and returns 201 Created with SHA-256 hash", async () => {
      const testAppId = `app_api_test_${randomUUID().slice(0, 6)}`;
      const request = new Request("http://localhost:3000/api/apps", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:admin,role:developer",
        },
        body: JSON.stringify({
          id: testAppId,
          name: "API Test Plugin",
          version: "1.0.0",
          author: "Integration Tester",
          icon: "🚀",
          targetScope: "project",
          requiredRoles: ["role:tester"],
          requiredCapabilities: ["test:action"],
          componentSource: "ApiTestPluginSource",
        }),
      });

      const response = await postAppsRoute(request);
      assert.equal(response.status, 201);

      const data = await response.json();
      assert.equal(data.success, true);
      assert.equal(data.app.id, testAppId);
      assert.ok(data.integrityHash);
      assert.equal(data.integrityHash.length, 64);
    });

    it("T3.3: POST /api/apps rejects unauthorized caller roles with 403 Forbidden and malformed payloads with 400 Bad Request", async () => {
      // 403 Forbidden when caller lacks developer or admin role
      const unauthRequest = new Request("http://localhost:3000/api/apps", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:viewer,role:external_guest",
        },
        body: JSON.stringify({
          id: "app_unauthorized",
          name: "Unauthorized App",
          author: "Vendor",
          targetScope: "project",
          componentSource: "Code",
        }),
      });

      const unauthResponse = await postAppsRoute(unauthRequest);
      assert.equal(unauthResponse.status, 403);
      const unauthData = await unauthResponse.json();
      assert.equal(unauthData.success, false);

      // 400 Bad Request when schema fails
      const badRequest = new Request("http://localhost:3000/api/apps", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:admin",
        },
        body: JSON.stringify({
          // missing id, name, author, targetScope
          componentSource: "CodeOnly",
        }),
      });

      const badResponse = await postAppsRoute(badRequest);
      assert.equal(badResponse.status, 400);
      const badData = await badResponse.json();
      assert.equal(badData.success, false);
    });

    it("T3.4: GET /api/apps/[id] returns 200 OK for existing app; returns 404 Not Found for missing app", async () => {
      const appId = `app_installed_${randomUUID().slice(0, 8)}`;
      const runtime = await runtimeService.ready();
      runtimeService.apps.install({
        id: appId, name: "Installed company app", version: "1.0.0", author: "Test",
        targetScope: "project", componentSource: "InstalledComponent",
      });
      await runtime.ledger.whenDurable();
      const reqExisting = new Request(`http://localhost:3000/api/apps/${appId}`);
      const resExisting = await getAppByIdRoute(reqExisting, {
        params: Promise.resolve({ id: appId }),
      });
      assert.equal(resExisting.status, 200);
      const dataExisting = await resExisting.json();
      assert.equal(dataExisting.success, true);
      assert.equal(dataExisting.app.id, appId);

      // Non-existent app
      const reqMissing = new Request("http://localhost:3000/api/apps/app_non_existent");
      const resMissing = await getAppByIdRoute(reqMissing, {
        params: Promise.resolve({ id: "app_non_existent" }),
      });
      assert.equal(resMissing.status, 404);
      const dataMissing = await resMissing.json();
      assert.equal(dataMissing.success, false);
    });

    it("T3.5: POST /api/apps/[id]/toggle toggles active/disabled status and handles 404/400 errors", async () => {
      const toggleId = `app_toggle_api_${randomUUID().slice(0, 6)}`;
      runtimeService.apps.install({
        id: toggleId,
        name: "Toggle API App",
        author: "Atlas",
        targetScope: "project",
        componentSource: "Source",
        status: "active",
      });

      // Toggle to disabled
      const reqDisable = new Request(`http://localhost:3000/api/apps/${toggleId}/toggle`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-actor-roles": "role:admin" },
        body: JSON.stringify({ action: "disable" }),
      });
      const resDisable = await postToggleAppRoute(reqDisable, {
        params: Promise.resolve({ id: toggleId }),
      });
      assert.equal(resDisable.status, 200);
      const dataDisable = await resDisable.json();
      assert.equal(dataDisable.status, "disabled");

      // Toggle back to active
      const reqEnable = new Request(`http://localhost:3000/api/apps/${toggleId}/toggle`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-actor-roles": "role:admin" },
        body: JSON.stringify({ action: "enable" }),
      });
      const resEnable = await postToggleAppRoute(reqEnable, {
        params: Promise.resolve({ id: toggleId }),
      });
      assert.equal(resEnable.status, 200);
      const dataEnable = await resEnable.json();
      assert.equal(dataEnable.status, "active");

      // 400 on invalid action
      const reqInvalid = new Request(`http://localhost:3000/api/apps/${toggleId}/toggle`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-actor-roles": "role:admin" },
        body: JSON.stringify({ action: "corrupt_action" }),
      });
      const resInvalid = await postToggleAppRoute(reqInvalid, {
        params: Promise.resolve({ id: toggleId }),
      });
      assert.equal(resInvalid.status, 400);

      // 404 on missing app
      const req404 = new Request("http://localhost:3000/api/apps/app_ghost/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-actor-roles": "role:admin" },
      });
      const res404 = await postToggleAppRoute(req404, {
        params: Promise.resolve({ id: "app_ghost" }),
      });
      assert.equal(res404.status, 404);
    });

    it("T3.6: POST /api/apps and POST /api/apps/[id]/toggle reject requests when x-actor-roles header is missing with 403 Forbidden", async () => {
      // 1. Missing header on POST /api/apps
      const reqPost = new Request("http://localhost:3000/api/apps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "app_no_auth",
          name: "No Auth App",
          author: "Unknown",
          targetScope: "project",
          componentSource: "Plugin",
        }),
      });
      const resPost = await postAppsRoute(reqPost);
      assert.equal(resPost.status, 403);

      // 2. Missing header on POST /api/apps/[id]/toggle
      const reqToggle = new Request("http://localhost:3000/api/apps/app_crm_pipeline/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disable" }),
      });
      const resToggle = await postToggleAppRoute(reqToggle, {
        params: Promise.resolve({ id: "app_crm_pipeline" }),
      });
      assert.equal(resToggle.status, 403);
    });

    it("T3.7: DELETE /api/apps/[id] rejects unauthenticated callers with 403 Forbidden and permits authorized administrators", async () => {
      const deleteAppId = `app_del_test_${randomUUID().slice(0, 6)}`;
      runtimeService.apps.install({
        id: deleteAppId,
        name: "Delete Route Test App",
        author: "Atlas",
        targetScope: "project",
        componentSource: "Plugin",
        status: "active",
      });

      // 1. Missing header on DELETE /api/apps/[id] -> 403
      const reqUnauth = new Request(`http://localhost:3000/api/apps/${deleteAppId}`, {
        method: "DELETE",
      });
      const resUnauth = await deleteAppByIdRoute(reqUnauth, {
        params: Promise.resolve({ id: deleteAppId }),
      });
      assert.equal(resUnauth.status, 403);

      // 2. Authorized admin on DELETE /api/apps/[id] -> 200
      const reqAuth = new Request(`http://localhost:3000/api/apps/${deleteAppId}`, {
        method: "DELETE",
        headers: { "x-actor-roles": "role:admin" },
      });
      const resAuth = await deleteAppByIdRoute(reqAuth, {
        params: Promise.resolve({ id: deleteAppId }),
      });
      assert.equal(resAuth.status, 200);
      const dataAuth = await resAuth.json();
      assert.equal(dataAuth.success, true);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Section 4: SDK Context Isolation & State Footprint OCC
  // ─────────────────────────────────────────────────────────────
  describe("Section 4: SDK Context Isolation & State Footprint OCC", () => {
    const scope: HierarchyScope = {
      level: "project",
      companyId: "company-atlas",
      workspaceId: "ws-fleet-ops",
      projectId: "proj-contract-settlement",
    };

    const dummyApp: AppDefinition = {
      id: "app_test_sdk",
      name: "SDK Test App",
      version: "1.0.0",
      author: "Test",
      icon: "⚡",
      description: "SDK Context Isolation Test",
      targetScope: "project",
      requiredRoles: ["role:sales"],
      requiredCapabilities: ["crm:close_deal"],
      componentSource: "CrmPipelinePlugin",
      status: "active",
      integrityHash: "hash",
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    it("T4.1: createEconaraAppContext injects scoped worldModel, executeCapability, events, and user", () => {
      const context = createEconaraAppContext({
        app: dummyApp,
        scope,
        user: {
          actorId: "actor:human:alex_r",
          name: "Alex Rivera",
          roles: ["role:sales", "role:finance:treasury_director"],
        },
      });

      assert.ok(context.worldModel);
      assert.equal(typeof context.worldModel.getState, "function");
      assert.equal(typeof context.worldModel.setState, "function");
      assert.equal(typeof context.executeCapability, "function");
      assert.ok(context.events);
      assert.equal(typeof context.events.subscribe, "function");
      assert.equal(context.user.actorId, "actor:human:alex_r");
      assert.equal(context.app.id, "app_test_sdk");
    });

    it("T4.2: worldModel automatically scopes keys with hierarchy path, preventing leakage", () => {
      const context = createEconaraAppContext({
        app: dummyApp,
        scope,
        user: { actorId: "actor:root", name: "Root", roles: ["*"] },
      });

      context.worldModel.setState("custom_metric", { score: 98 });
      const val = context.worldModel.getState<{ score: number }>("custom_metric");
      assert.equal(val?.score, 98);

      // Verify the underlying key in runtime.worldModel contains the hierarchy prefix
      const expectedPrefix = "workspaces/ws-fleet-ops/projects/proj-contract-settlement/apps/app_test_sdk/custom_metric";
      const directVal = runtimeService.runtime.worldModel.getState<{ score: number }>(expectedPrefix);
      assert.equal(directVal?.score, 98);
    });

    it("T4.3: worldModel reads and writes accurately record read/write sets in getFootprint()", () => {
      const context = createEconaraAppContext({
        app: dummyApp,
        scope,
      });

      context.worldModel.setState("key_w1", "val1");
      context.worldModel.setState("key_w2", "val2");
      context.worldModel.getState("key_r1");

      const fp = context.worldModel.getFootprint();
      assert.ok(fp.writeKeys.some((k) => k.endsWith("key_w1")));
      assert.ok(fp.writeKeys.some((k) => k.endsWith("key_w2")));
      assert.ok(fp.readKeys.some((k) => k.endsWith("key_r1")));
    });

    it("T4.4: State Footprint OCC detects conflicts when concurrent transactions violate Bernstein disjointness", () => {
      const fpA = {
        readKeys: ["resources/usd-escrow"],
        writeKeys: ["orders/order-101"],
      };

      // Disjoint transaction: reads and writes different commodity
      const fpB = {
        readKeys: ["resources/gpu-h100-hours"],
        writeKeys: ["orders/order-102"],
      };
      const checkDisjoint = checkFootprintDisjoint(fpA, fpB);
      assert.equal(checkDisjoint.isDisjoint, true);

      // Conflicting transaction: write-after-write hazard on orders/order-101
      const fpC = {
        readKeys: ["resources/usd-escrow"],
        writeKeys: ["orders/order-101"],
      };
      const checkConflict = checkFootprintDisjoint(fpA, fpC);
      assert.equal(checkConflict.isDisjoint, false);
      assert.ok(checkConflict.conflicts.includes("orders/order-101"));

      // Throws FootprintConflictError
      assert.throws(
        () => assertFootprintDisjoint(fpA, fpC),
        /State footprint conflict detected/
      );
    });

    it("T4.5: resource queries and reservations enforce Mathematical Conservation Laws (C_tot = C_avail + C_res)", async () => {
      const runtime = await runtimeService.ready();
      runtime.registerResource({
        id: "sdk-capacity", name: "SDK capacity", type: "capacity", unit: "units",
        totalCapacity: 10, availableCapacity: 10,
      });
      const context = createEconaraAppContext({
        app: dummyApp,
        scope,
      });

      const escrow = context.worldModel.getResource("sdk-capacity");
      assert.ok(escrow);
      const delta = Math.abs(escrow.totalCapacity - (escrow.availableCapacity + escrow.reservedCapacity));
      assert.ok(delta < 1e-9, `Conservation invariant violated: delta = ${delta}`);
    });

    it("T4.6: worldModel.setState and deleteState prevent unauthorized mutations outside the app scoped namespace unless actor is root/admin", () => {
      // 1. Guest/non-admin actor attempting cross-tenant / global key mutation
      const contextGuest = createEconaraAppContext({
        app: dummyApp,
        scope,
        user: { actorId: "actor:guest_user", name: "Guest", roles: ["role:sales"] },
      });

      // Attempting to overwrite cross-tenant company state
      assert.throws(
        () => {
          contextGuest.worldModel.setState("/companies/victim-tenant/credentials", { leaked: true });
        },
        (err: any) => err.code === "ERR_UNAUTHORIZED" || err.name === "UnauthorizedError"
      );

      // Attempting to delete global state
      assert.throws(
        () => {
          contextGuest.worldModel.deleteState("global/system_config");
        },
        (err: any) => err.code === "ERR_UNAUTHORIZED" || err.name === "UnauthorizedError"
      );

      // 2. Admin actor is permitted to perform cross-namespace writes
      const contextAdmin = createEconaraAppContext({
        app: dummyApp,
        scope,
        user: { actorId: "actor:root_admin", name: "Admin", roles: ["role:admin"] },
      });

      contextAdmin.worldModel.setState("global/system_config", { debug: false });
      assert.equal(contextAdmin.worldModel.getState<{ debug: boolean }>("global/system_config")?.debug, false);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Section 5: CapBAC Permission Gating in SDK
  // ─────────────────────────────────────────────────────────────
  describe("Section 5: CapBAC Permission Gating in SDK", () => {
    before(async () => {
      const runtime = await runtimeService.ready();
      runtime.registerAction({
        name: "crm:close_deal", version: "1.0.0", description: "Register a test deal outcome",
        schema: z.object({ dealId: z.string(), value: z.number().optional() }),
        policy: { whoMayRequest: { requiredRoles: ["role:sales", "role:admin", "guest"] } },
        execute: async ({ dealId }) => ({ dealId, closed: true }),
      });
    });

    const scope: HierarchyScope = {
      level: "project",
      companyId: "company-atlas",
      workspaceId: "ws-fleet-ops",
      projectId: "proj-contract-settlement",
    };

    const salesApp: AppDefinition = {
      id: "app_crm_pipeline",
      name: "AI CRM Deal Pipeline",
      version: "1.0.0",
      author: "Econara",
      icon: "📊",
      description: "CRM",
      targetScope: "project",
      requiredRoles: ["role:sales", "role:admin", "sales"],
      requiredCapabilities: ["crm:close_deal", "crm:create_deal", "escrow:reserve", "supplier_invoice_settlement"],
      componentSource: "CrmPipelinePlugin",
      status: "active",
      integrityHash: "hash-crm",
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    it("T5.1: executeCapability permits execution when actor holds required CapBAC roles", async () => {
      const context = createEconaraAppContext({
        app: salesApp,
        scope,
        user: {
          actorId: "actor:human:alex_r",
          name: "Alex Rivera",
          roles: ["role:sales", "role:admin"],
        },
      });

      const op = await context.executeCapability("crm:close_deal", {
        dealId: `deal-${randomUUID().slice(0, 6)}`,
        value: 5000,
      });

      assert.ok(op.id);
      assert.equal(op.actionName, "crm:close_deal");
      assert.ok(["verified", "settled"].includes(op.state));
    });

    it("T5.2: executeCapability rejects execution when actor lacks required roles with UnauthorizedError", async () => {
      const context = createEconaraAppContext({
        app: salesApp,
        scope,
        user: {
          actorId: "actor:human:viewer_sam",
          name: "Samira Khan",
          roles: ["role:logistics:viewer"], // lacks sales / admin role
        },
      });

      await assert.rejects(
        async () => {
          await context.executeCapability("crm:close_deal", { dealId: "deal-001" });
        },
        (err: any) => err.code === "ERR_CAPBAC_UNAUTHORIZED" || err.name === "UnauthorizedError"
      );
    });

    it("T5.3: rejects undeclared capabilities with UnauthorizedCapabilityError", async () => {
      const context = createEconaraAppContext({
        app: salesApp,
        scope,
        user: {
          actorId: "actor:root",
          name: "Root Admin",
          roles: ["*"], // Root user
        },
      });

      // App manifest does not declare 'fleet:dispatch_vessel' in requiredCapabilities
      await assert.rejects(
        async () => {
          await context.executeCapability("fleet:dispatch_vessel", { vesselId: "v-01" });
        },
        (err: any) => err instanceof UnauthorizedCapabilityError
      );
    });

    it("T5.4: rejects capability execution if app status is disabled with AppDisabledError", async () => {
      const disabledApp: AppDefinition = {
        ...salesApp,
        status: "disabled",
      };

      const context = createEconaraAppContext({
        app: disabledApp,
        scope,
        user: {
          actorId: "actor:root",
          name: "Root Admin",
          roles: ["*"],
        },
      });

      await assert.rejects(
        async () => {
          await context.executeCapability("crm:close_deal", { dealId: "deal-001" });
        },
        (err: any) => err instanceof AppDisabledError
      );
    });

    it("T5.5: blocks expired CapBAC tokens and enforces token maxAmount constraints", async () => {
      // 1. Expired token
      const expiredToken: CapBACAuthorityToken = {
        tokenId: "tok_expired_01",
        issuerActorId: "actor:root",
        issuerKeyId: "key-1",
        subjectActorId: "actor:guest",
        audienceTenantId: "company-atlas",
        actionPattern: "crm:*",
        constraints: {},
        validFrom: new Date(Date.now() - 3600000).toISOString(),
        validUntil: new Date(Date.now() - 100000).toISOString(), // expired 100s ago
        nonce: randomUUID(),
        delegationDepth: 0,
        signature: "sig",
      };

      const contextExpired = createEconaraAppContext({
        app: salesApp,
        scope,
        token: expiredToken,
      });

      await assert.rejects(
        async () => {
          await contextExpired.executeCapability("crm:close_deal", { dealId: "d-1", value: 100 });
        },
        (err: any) => err.message.includes("expired")
      );

      // 2. Token constraint: maxAmount violation
      const constrainedToken: CapBACAuthorityToken = {
        tokenId: "tok_constrained_02",
        issuerActorId: "actor:root",
        issuerKeyId: "key-1",
        subjectActorId: "actor:guest",
        audienceTenantId: "company-atlas",
        actionPattern: "crm:*",
        constraints: { maxAmount: 10000 },
        validFrom: new Date(Date.now() - 10000).toISOString(),
        validUntil: new Date(Date.now() + 3600000).toISOString(),
        nonce: randomUUID(),
        delegationDepth: 0,
        signature: "sig",
      };

      const contextConstrained = createEconaraAppContext({
        app: salesApp,
        scope,
        token: constrainedToken,
      });

      await assert.rejects(
        async () => {
          // Attempting $25,000 when maxAmount is $10,000
          await contextConstrained.executeCapability("crm:close_deal", { dealId: "d-2", value: 25000 });
        },
        (err: any) => err.message.includes("exceeds token maxAmount") || err.name === "UnauthorizedError"
      );
    });

    it("T5.6: rejects capability execution if app status is 'installed' with AppDisabledError", async () => {
      const installedApp: AppDefinition = {
        ...salesApp,
        id: "app_installed_only",
        status: "installed",
      };

      const contextInstalled = createEconaraAppContext({
        app: installedApp,
        scope,
        actor: {
          id: "actor:admin",
          name: "Admin",
          type: "human",
          companyId: "company-atlas",
          roles: ["role:admin"],
        },
      });

      await assert.rejects(
        async () => {
          await contextInstalled.executeCapability("crm:close_deal", { dealId: "deal-001" });
        },
        (err: any) => err instanceof AppDisabledError
      );
    });

    it("T5.7: rejects CapBAC authority token when subjectActorId does not match current actor (prevents token theft)", async () => {
      const tokenForAlice: CapBACAuthorityToken = {
        tokenId: "tok_alice_01",
        issuerActorId: "actor:root",
        issuerKeyId: "key-1",
        subjectActorId: "actor:alice",
        audienceTenantId: "company-atlas",
        actionPattern: "crm:*",
        constraints: {},
        validFrom: new Date(Date.now() - 10000).toISOString(),
        validUntil: new Date(Date.now() + 3600000).toISOString(),
        nonce: randomUUID(),
        delegationDepth: 0,
        signature: "sig",
      };

      // Attacker Bob tries to use Alice's token
      const contextBobWithAliceToken = createEconaraAppContext({
        app: salesApp,
        scope,
        token: tokenForAlice,
        actor: {
          id: "actor:bob",
          name: "Bob Malicious",
          type: "human",
          companyId: "company-atlas",
          roles: ["guest"],
        },
      });

      await assert.rejects(
        async () => {
          await contextBobWithAliceToken.executeCapability("crm:close_deal", { dealId: "deal-stolen" });
        },
        (err: any) => err instanceof CapBACTokenError && err.message.includes("subject actor mismatch")
      );
    });

    it("T5.8: CapBAC token with wildcard subjectActorId (*) is accepted, and mismatched audienceTenantId is rejected", async () => {
      // 1. Wildcard subjectActorId ("*") allows any actor
      const wildcardToken: CapBACAuthorityToken = {
        tokenId: "tok_wildcard_01",
        issuerActorId: "actor:root",
        issuerKeyId: "key-1",
        subjectActorId: "*",
        audienceTenantId: "company-atlas",
        actionPattern: "crm:*",
        constraints: {},
        validFrom: new Date(Date.now() - 10000).toISOString(),
        validUntil: new Date(Date.now() + 3600000).toISOString(),
        nonce: randomUUID(),
        delegationDepth: 0,
        signature: "sig",
      };

      const contextWildcard = createEconaraAppContext({
        app: salesApp,
        scope,
        token: wildcardToken,
        actor: {
          id: "actor:any_worker",
          name: "Any Worker",
          type: "human",
          companyId: "company-atlas",
          roles: ["guest"],
        },
      });

      const op = await contextWildcard.executeCapability("crm:close_deal", { dealId: "deal-wildcard" });
      assert.ok(op.id);

      // 2. Mismatched audienceTenantId is rejected
      const foreignToken: CapBACAuthorityToken = {
        ...wildcardToken,
        tokenId: "tok_foreign_02",
        audienceTenantId: "company-other-tenant",
      };

      const contextForeign = createEconaraAppContext({
        app: salesApp,
        scope, // scope has companyId: "company-atlas"
        token: foreignToken,
        actor: {
          id: "actor:any_worker",
          name: "Any Worker",
          type: "human",
          companyId: "company-atlas",
          roles: ["guest"],
        },
      });

      await assert.rejects(
        async () => {
          await contextForeign.executeCapability("crm:close_deal", { dealId: "deal-foreign" });
        },
        (err: any) => err instanceof CapBACTokenError && err.message.includes("audience")
      );
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Section 6: AppPluginContainer & Reference BYOC Plugins
  // ─────────────────────────────────────────────────────────────
  describe("Section 6: AppPluginContainer & Reference BYOC Plugins", () => {
    const scope: HierarchyScope = {
      level: "project",
      companyId: "company-atlas",
      workspaceId: "ws-fleet-ops",
      projectId: "proj-contract-settlement",
    };

    it("T6.1: renders reference app_crm_pipeline inside AppPluginContainer", () => {
      const crmApp: AppDefinition = {
        id: "app_crm_pipeline",
        name: "AI CRM Deal Pipeline",
        version: "1.0.0",
        author: "Econara",
        icon: "📊",
        description: "Bilateral Valueflows CRM pipeline.",
        targetScope: "project",
        requiredRoles: ["role:sales", "role:admin"],
        requiredCapabilities: ["crm:close_deal"],
        componentSource: "CrmPipelinePlugin",
        status: "active",
        integrityHash: "hash-crm",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const html = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(AppPluginContainer, { app: crmApp, scope })
        )
      );

      assert.ok(html.includes("Customer Pipeline BYOC App"), "Should render CRM pipeline title");
      assert.ok(html.includes("Global Logistics TEU Forward Contract"), "Should render pipeline deals");
    });

    it("T6.2: renders reference app_fleet_dispatch inside AppPluginContainer", () => {
      const fleetApp: AppDefinition = {
        id: "app_fleet_dispatch",
        name: "Autonomous Fleet Dispatch Terminal",
        version: "1.0.0",
        author: "Atlas",
        icon: "🗺️",
        description: "Telematics fleet dispatch interface.",
        targetScope: "project",
        requiredRoles: ["role:logistics:dispatcher", "role:admin"],
        requiredCapabilities: ["fleet:dispatch_vessel"],
        componentSource: "FleetDispatchPlugin",
        status: "active",
        integrityHash: "hash-fleet",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const html = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(AppPluginContainer, { app: fleetApp, scope })
        )
      );

      assert.ok(html.includes("Telematics Dispatch Map BYOC App"), "Should render fleet dispatch title");
      assert.ok(html.includes("GPS Telematics"), "Should render GPS telematics container");
      assert.ok(html.includes("MV Nordic Star"), "Should render vessel list");
    });

    it("T6.3: renders reference app_trading_terminal inside AppPluginContainer", () => {
      const tradingApp: AppDefinition = {
        id: "app_trading_terminal",
        name: "Sovereign Capacity Trading Terminal",
        version: "1.0.0",
        author: "Sovereign",
        icon: "⚡",
        description: "Capacity orderbook.",
        targetScope: "project",
        requiredRoles: ["role:trader", "role:admin"],
        requiredCapabilities: ["trading:submit_order"],
        componentSource: "TradingTerminalPlugin",
        status: "active",
        integrityHash: "hash-trading",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const html = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(AppPluginContainer, { app: tradingApp, scope })
        )
      );

      assert.ok(html.includes("Trading Terminal BYOC App"), "Should render trading terminal title");
      assert.ok(html.includes("BID LIQUIDITY"), "Should render bid liquidity card");
      assert.ok(html.includes("ASK LIQUIDITY"), "Should render ask liquidity card");
    });

    it("T6.4: renders CapBACAccessDenied banner when current actor lacks required roles", () => {
      const restrictedApp: AppDefinition = {
        id: "app_restricted_treasury",
        name: "Restricted Treasury App",
        version: "1.0.0",
        author: "Atlas",
        icon: "🔒",
        description: "High-security treasury.",
        targetScope: "company",
        requiredRoles: ["role:finance:treasury_director"],
        requiredCapabilities: ["financial:disburse"],
        componentSource: "TreasuryComponent",
        status: "active",
        integrityHash: "hash",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // viewer_sam holds only role:logistics:viewer
      const viewerActor = PRESET_ACTORS.find((a) => a.id === "actor:human:viewer_sam")!;

      const html = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: viewerActor },
          React.createElement(AppPluginContainer, {
            app: restrictedApp,
            scope,
            actor: { ...viewerActor, type: "human", companyId: "company-atlas" },
          })
        )
      );

      assert.ok(html.includes("CapBAC Access Denied"), "Should render access denied notice");
      assert.ok(html.includes("role:finance:treasury_director"), "Should state required role");
    });

    it("T6.5: renders AppDisabledNotice banner when app status is disabled", () => {
      const disabledApp: AppDefinition = {
        id: "app_disabled_check",
        name: "Disabled Plugin",
        version: "1.0.0",
        author: "Atlas",
        icon: "⏸️",
        description: "Disabled app.",
        targetScope: "project",
        requiredRoles: [],
        requiredCapabilities: [],
        componentSource: "DisabledComponent",
        status: "disabled",
        integrityHash: "hash",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const html = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(AppPluginContainer, { app: disabledApp, scope })
        )
      );

      assert.ok(html.includes("Application Suspended"), "Should render suspended notice");
      assert.ok(html.includes("disabled"), "Should indicate status is disabled");
    });

    it("T6.6: PluginErrorBoundary safely catches guest runtime errors without breaking Cockpit", () => {
      const err = new Error("Guest memory fault simulated in sandboxed plugin");
      const derived = PluginErrorBoundary.getDerivedStateFromError(err);
      assert.equal(derived.hasError, true);
      assert.equal(derived.error?.message, "Guest memory fault simulated in sandboxed plugin");

      // Verify boundary renders diagnostic error card when error state is active
      const boundary = new PluginErrorBoundary({
        appId: "buggy_app",
        appName: "Buggy App",
        children: null,
      });
      boundary.state = { hasError: true, error: err };
      const rendered = boundary.render();
      const html = renderToStaticMarkup(rendered as React.ReactElement);

      assert.ok(html.includes("Plugin Runtime Fault: Buggy App"), "Should render diagnostic error card");
      assert.ok(html.includes("Guest memory fault simulated in sandboxed plugin"), "Should display error details");
    });

    it("T6.7: verifies ByocAppChannel renders reference apps for trading-terminal, dispatch-map, crm-pipeline", () => {
      const mockProject: Project = {
        id: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        companyId: "company-atlas",
        name: "Freight Settlement",
        slug: "contract-settlement",
        description: "Bilateral SLAs",
        status: "active",
        health: "healthy",
        channels: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const htmlTrading = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(ByocAppChannel, { project: mockProject, channelSlug: "trading-terminal" })
        )
      );
      assert.ok(htmlTrading.includes("Trading Terminal BYOC App"), "ByocAppChannel should render trading terminal");
      assert.ok(htmlTrading.includes("BID LIQUIDITY"), "ByocAppChannel should render bid liquidity");

      const htmlDispatch = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(ByocAppChannel, { project: mockProject, channelSlug: "dispatch-map" })
        )
      );
      assert.ok(htmlDispatch.includes("Telematics Dispatch Map BYOC App"), "ByocAppChannel should render dispatch map");
      assert.ok(htmlDispatch.includes("GPS Telematics"), "ByocAppChannel should render GPS Telematics");

      const htmlCrm = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(ByocAppChannel, { project: mockProject, channelSlug: "crm-pipeline" })
        )
      );
      assert.ok(htmlCrm.includes("Customer Pipeline BYOC App"), "ByocAppChannel should render CRM pipeline");
    });

    it("T6.8: renders Application Pending Activation notice when app status is 'installed'", () => {
      const installedApp: AppDefinition = {
        id: "app_pending_activation",
        name: "Pending Activation App",
        version: "1.0.0",
        author: "Atlas",
        icon: "📦",
        description: "Freshly installed app awaiting activation.",
        targetScope: "project",
        requiredRoles: [],
        requiredCapabilities: [],
        componentSource: "TestPlugin",
        status: "installed",
        integrityHash: "hash-installed",
        installedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const html = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(AppPluginContainer, { app: installedApp, scope })
        )
      );

      assert.ok(html.includes("Application Pending Activation"), "Should render pending activation notice");
      assert.ok(html.includes("installed"), "Should indicate status is installed");
      assert.ok(html.includes("blocked until activated"), "Should note capabilities are blocked until activated");
    });

    it("T6.9: ByocAppChannel renders dynamic app channel when channel slug starts with app_", () => {
      const mockProject: Project = {
        id: "proj-contract-settlement",
        workspaceId: "ws-fleet-ops",
        companyId: "company-atlas",
        name: "Freight Settlement",
        slug: "contract-settlement",
        description: "Bilateral SLAs",
        status: "active",
        health: "healthy",
        channels: [
          {
            id: "ch-custom-app",
            name: "CRM Pipeline Channel",
            slug: "app_crm_pipeline",
            type: "byoc_app",
            enabled: true,
            order: 0,
            config: {
              icon: "📊",
              appId: "app_crm_pipeline",
            },
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const html = renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: PRESET_ACTORS[0] },
          React.createElement(ByocAppChannel, { project: mockProject, channelSlug: "app_crm_pipeline" })
        )
      );

      assert.ok(html.includes("Customer Pipeline BYOC App") || html.includes("app_crm_pipeline"), "Should render app in dynamic channel");
    });
  });
});
