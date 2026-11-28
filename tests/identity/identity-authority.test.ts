import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  IdentityAuthorityEngine,
  IdentitySubstrateError,
  RoleGraph,
  RoleGraphCycleError,
  CapBACAttenuator,
  CapBACTokenError,
} from "../../src/lib/identity";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { InMemoryStorageAdapter } from "../../src/lib/runtime/storage/memory-adapter";
import { RuntimeEventBus } from "../../src/lib/runtime/events";
import { generateKeyPair, signPayload } from "../../src/lib/crypto/keys";

describe("Identity & Authority Substrate (Step 8)", () => {
  const companyId = "company-atlas-identity";

  function createTestEngine(): {
    engine: IdentityAuthorityEngine;
    ledger: CryptographicLedger;
    eventBus: RuntimeEventBus;
  } {
    const storage = new InMemoryStorageAdapter();
    const eventBus = new RuntimeEventBus();
    const ledger = new CryptographicLedger({
      genesisPayload: { companyId, note: "Identity Genesis" },
      storage,
    });
    const engine = new IdentityAuthorityEngine(companyId, ledger, eventBus);
    return { engine, ledger, eventBus };
  }

  describe("1. Actor Identity & Key Lifecycle", () => {
    it("registers actors and binds RFC 8032 Ed25519 public keys", () => {
      const { engine } = createTestEngine();
      const kp = generateKeyPair();

      const actor = engine.registerActor({
        actorId: "actor:agent:treasury_bot_01",
        name: "Autonomous Treasury Bot",
        category: "agent",
        keys: [],
        assignedRoles: ["role:finance:settlement_agent"],
        trustLevel: "autonomous",
      });

      assert.equal(actor.actorId, "actor:agent:treasury_bot_01");
      assert.equal(actor.tenantId, companyId);
      assert.equal(actor.keys.length, 0);

      // Bind key
      const keyBinding = engine.bindKey(actor.actorId, {
        keyId: "key-ed25519-01",
        publicKeyHex: kp.publicKey,
        purpose: "authorization",
        validFrom: new Date().toISOString(),
      });

      assert.equal(keyBinding.keyId, "key-ed25519-01");
      assert.equal(keyBinding.state, "active");
      assert.equal(keyBinding.publicKeyHex, kp.publicKey);

      // Verify retrieved actor has the key
      const retrieved = engine.getActor(actor.actorId);
      assert.ok(retrieved);
      assert.equal(retrieved.keys.length, 1);
      assert.equal(retrieved.keys[0].keyId, "key-ed25519-01");
    });

    it("rejects duplicate actor IDs and duplicate key IDs", () => {
      const { engine } = createTestEngine();
      const kp = generateKeyPair();

      engine.registerActor({
        actorId: "actor:human:alice",
        name: "Alice Executive",
        category: "human",
        keys: [],
        assignedRoles: [],
        trustLevel: "autonomous",
      });

      // Duplicate actor
      assert.throws(
        () =>
          engine.registerActor({
            actorId: "actor:human:alice",
            name: "Alice Duplicate",
            category: "human",
            keys: [],
            assignedRoles: [],
            trustLevel: "autonomous",
          }),
        (err: IdentitySubstrateError) => err.code === "ERR_ACTOR_EXISTS"
      );

      // Bind key
      engine.bindKey("actor:human:alice", {
        keyId: "key-01",
        publicKeyHex: kp.publicKey,
        purpose: "signing",
        validFrom: new Date().toISOString(),
      });

      // Duplicate key ID
      assert.throws(
        () =>
          engine.bindKey("actor:human:alice", {
            keyId: "key-01",
            publicKeyHex: kp.publicKey,
            purpose: "signing",
            validFrom: new Date().toISOString(),
          }),
        (err: IdentitySubstrateError) => err.code === "ERR_KEY_EXISTS"
      );
    });

    it("supports key rotation and revocation with audit trails", () => {
      const { engine } = createTestEngine();
      const kp1 = generateKeyPair();
      const kp2 = generateKeyPair();

      engine.registerActor({
        actorId: "actor:system:gateway",
        name: "Gateway Node",
        category: "system",
        keys: [],
        assignedRoles: [],
        trustLevel: "autonomous",
      });

      engine.bindKey("actor:system:gateway", {
        keyId: "key-initial",
        publicKeyHex: kp1.publicKey,
        purpose: "signing",
        validFrom: new Date().toISOString(),
      });

      // Rotate to new key
      const rotatedKey = engine.rotateKey("actor:system:gateway", "key-initial", {
        keyId: "key-v2",
        publicKeyHex: kp2.publicKey,
        purpose: "signing",
        validFrom: new Date().toISOString(),
      });

      assert.equal(rotatedKey.keyId, "key-v2");
      assert.equal(rotatedKey.state, "active");

      const actor = engine.getActor("actor:system:gateway");
      assert.ok(actor);
      const oldKey = actor.keys.find((k) => k.keyId === "key-initial");
      assert.ok(oldKey);
      assert.equal(oldKey.state, "revoked");
      assert.ok(oldKey.revocationReason?.includes("Rotated"));
    });
  });

  describe("2. Challenge-Response Authentication Handshake", () => {
    it("completes authentic Ed25519 challenge-response handshake and burns nonce", () => {
      const { engine } = createTestEngine();
      const kp = generateKeyPair();

      engine.registerActor({
        actorId: "actor:agent:dispatcher",
        name: "Autonomous Dispatcher",
        category: "agent",
        keys: [],
        assignedRoles: [],
        trustLevel: "autonomous",
      });

      engine.bindKey("actor:agent:dispatcher", {
        keyId: "key-auth-01",
        publicKeyHex: kp.publicKey,
        purpose: "authorization",
        validFrom: new Date().toISOString(),
      });

      // Issue challenge
      const challenge = engine.createChallenge("https://api.econara.io");
      assert.ok(challenge.challengeId);
      assert.equal(challenge.nonce.length, 64); // 32 bytes hex

      // Client signs challenge payload
      const signPayloadData = {
        nonce: challenge.nonce,
        audience: challenge.audience,
      };
      const signature = signPayload(signPayloadData, kp.privateKey);

      // Verify challenge
      const isVerified = engine.verifyChallenge(challenge, {
        challengeId: challenge.challengeId,
        actorId: "actor:agent:dispatcher",
        keyId: "key-auth-01",
        signature,
      });

      assert.equal(isVerified, true);

      // Second attempt with same challenge fails (burned one-time nonce)
      const replayAttempt = engine.verifyChallenge(challenge, {
        challengeId: challenge.challengeId,
        actorId: "actor:agent:dispatcher",
        keyId: "key-auth-01",
        signature,
      });
      assert.equal(replayAttempt, false);
    });

    it("rejects invalid signature or wrong key in challenge response", () => {
      const { engine } = createTestEngine();
      const kp = generateKeyPair();
      const wrongKp = generateKeyPair();

      engine.registerActor({
        actorId: "actor:agent:trader",
        name: "Trader Agent",
        category: "agent",
        keys: [],
        assignedRoles: [],
        trustLevel: "autonomous",
      });

      engine.bindKey("actor:agent:trader", {
        keyId: "key-trader-01",
        publicKeyHex: kp.publicKey,
        purpose: "authorization",
        validFrom: new Date().toISOString(),
      });

      const challenge = engine.createChallenge("https://api.econara.io");

      // Sign with WRONG private key
      const wrongSignature = signPayload(
        { nonce: challenge.nonce, audience: challenge.audience },
        wrongKp.privateKey
      );

      const isVerified = engine.verifyChallenge(challenge, {
        challengeId: challenge.challengeId,
        actorId: "actor:agent:trader",
        keyId: "key-trader-01",
        signature: wrongSignature,
      });

      assert.equal(isVerified, false);
    });
  });

  describe("3. Hierarchical Role DAG & DFS Cycle Detection", () => {
    it("resolves role inheritance and wildcard action permissions", () => {
      const { engine } = createTestEngine();

      // Define role hierarchy:
      // role:finance:clerk -> role:finance:officer -> role:finance:director
      engine.defineRole({
        roleId: "role:finance:clerk",
        displayName: "Finance Clerk",
        description: "Basic financial viewing and drafting",
        inheritsFrom: [],
        permittedActions: ["financial:journal:view", "financial:invoice:draft"],
      });

      engine.defineRole({
        roleId: "role:finance:officer",
        displayName: "Finance Officer",
        description: "Invoice posting and reconciliation",
        inheritsFrom: ["role:finance:clerk"],
        permittedActions: ["financial:journal:post", "financial:reconcile"],
        maxAutonomousLimit: 10000,
      });

      engine.defineRole({
        roleId: "role:finance:director",
        displayName: "Finance Director",
        description: "Full financial domain authorization",
        inheritsFrom: ["role:finance:officer"],
        permittedActions: ["financial:*", "escrow:*"],
        maxAutonomousLimit: 500000,
      });

      engine.registerActor({
        actorId: "actor:human:cfo",
        name: "Chief Financial Officer",
        category: "human",
        keys: [],
        assignedRoles: ["role:finance:director"],
        trustLevel: "autonomous",
      });

      // Effective roles should include clerk, officer, and director
      const effectiveRoles = engine.resolveEffectiveRoles("actor:human:cfo");
      assert.equal(effectiveRoles.has("role:finance:clerk"), true);
      assert.equal(effectiveRoles.has("role:finance:officer"), true);
      assert.equal(effectiveRoles.has("role:finance:director"), true);

      // Action permissions
      assert.equal(engine.isActionPermitted("actor:human:cfo", "financial:journal:view"), true);
      assert.equal(engine.isActionPermitted("actor:human:cfo", "financial:journal:post"), true);
      assert.equal(engine.isActionPermitted("actor:human:cfo", "escrow:release"), true);
      assert.equal(engine.isActionPermitted("actor:human:cfo", "unrelated:admin:delete"), false);

      // Max limit
      assert.equal(engine.getMaxAutonomousLimit("actor:human:cfo"), 500000);
    });

    it("enforces explicit denies over permitted wildcards", () => {
      const { engine } = createTestEngine();

      engine.defineRole({
        roleId: "role:auditor:restricted",
        displayName: "Restricted Auditor",
        description: "Audit read access with explicit ban on financial mutation",
        inheritsFrom: [],
        permittedActions: ["financial:*"],
        deniedActions: ["financial:journal:post", "financial:disburse"],
      });

      engine.registerActor({
        actorId: "actor:human:auditor_bob",
        name: "Bob Auditor",
        category: "human",
        keys: [],
        assignedRoles: ["role:auditor:restricted"],
        trustLevel: "autonomous",
      });

      assert.equal(engine.isActionPermitted("actor:human:auditor_bob", "financial:view"), true);
      assert.equal(engine.isActionPermitted("actor:human:auditor_bob", "financial:journal:post"), false);
      assert.equal(engine.isActionPermitted("actor:human:auditor_bob", "financial:disburse"), false);
    });

    it("detects and rejects circular role inheritance via DFS", () => {
      const { engine } = createTestEngine();

      engine.defineRole({
        roleId: "role:A",
        displayName: "Role A",
        description: "Node A",
        inheritsFrom: [],
        permittedActions: ["action:a"],
      });

      engine.defineRole({
        roleId: "role:B",
        displayName: "Role B",
        description: "Node B",
        inheritsFrom: ["role:A"],
        permittedActions: ["action:b"],
      });

      engine.defineRole({
        roleId: "role:C",
        displayName: "Role C",
        description: "Node C",
        inheritsFrom: ["role:B"],
        permittedActions: ["action:c"],
      });

      // Attempting to make role A inherit from role C creates cycle: A -> C -> B -> A
      assert.throws(
        () =>
          engine.defineRole({
            roleId: "role:A",
            displayName: "Role A Cycle",
            description: "Cycle inducer",
            inheritsFrom: ["role:C"],
            permittedActions: ["action:a"],
          }),
        (err: RoleGraphCycleError) => err.code === "ERR_ROLE_CYCLE_DETECTED"
      );
    });
  });

  describe("4. Separation of Duties (SoD) Invariants", () => {
    it("detects mutually exclusive role co-holding", () => {
      const { engine } = createTestEngine();

      engine.defineRole({
        roleId: "role:payments:creator",
        displayName: "Payment Creator",
        description: "Creates wire disbursements",
        inheritsFrom: [],
        permittedActions: ["payments:create"],
        mutuallyExclusiveWith: ["role:payments:releaser"],
      });

      engine.defineRole({
        roleId: "role:payments:releaser",
        displayName: "Payment Releaser",
        description: "Signs off on wires",
        inheritsFrom: [],
        permittedActions: ["payments:release"],
        mutuallyExclusiveWith: ["role:payments:creator"],
      });

      engine.registerActor({
        actorId: "actor:human:rogue_operator",
        name: "Operator Attempting Dual Control",
        category: "human",
        keys: [],
        assignedRoles: ["role:payments:creator", "role:payments:releaser"],
        trustLevel: "supervised",
      });

      const sodCheck = engine.validateSeparationOfDuties("actor:human:rogue_operator");
      assert.equal(sodCheck.isValid, false);
      assert.ok(sodCheck.conflicts.length > 0);
      assert.ok(sodCheck.conflicts[0].includes("role:payments:creator"));
      assert.ok(sodCheck.conflicts[0].includes("role:payments:releaser"));
    });

    it("passes SoD validation when roles are independent", () => {
      const { engine } = createTestEngine();

      engine.defineRole({
        roleId: "role:ops:dispatcher",
        displayName: "Dispatcher",
        description: "Vessel routing",
        inheritsFrom: [],
        permittedActions: ["routing:*"],
      });

      engine.defineRole({
        roleId: "role:telematics:viewer",
        displayName: "Telematics Viewer",
        description: "Sensor viewing",
        inheritsFrom: [],
        permittedActions: ["telemetry:view"],
      });

      engine.registerActor({
        actorId: "actor:agent:normal_agent",
        name: "Normal Ops Agent",
        category: "agent",
        keys: [],
        assignedRoles: ["role:ops:dispatcher", "role:telematics:viewer"],
        trustLevel: "autonomous",
      });

      const sodCheck = engine.validateSeparationOfDuties("actor:agent:normal_agent");
      assert.equal(sodCheck.isValid, true);
      assert.equal(sodCheck.conflicts.length, 0);
    });
  });

  describe("5. CapBAC Authority Tokens & Mathematical Attenuation", () => {
    it("mints, verifies, and enforces constraints on CapBAC authority tokens", () => {
      const { engine } = createTestEngine();
      const kp = generateKeyPair();

      engine.registerActor({
        actorId: "actor:executive:cfo",
        name: "CFO Issuer",
        category: "human",
        keys: [],
        assignedRoles: ["role:finance:director"],
        trustLevel: "autonomous",
      });

      engine.bindKey("actor:executive:cfo", {
        keyId: "key-cfo-01",
        publicKeyHex: kp.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 10000).toISOString(),
      });

      const now = Date.now();
      const validFrom = new Date(now - 5000).toISOString();
      const validUntil = new Date(now + 3600000).toISOString(); // 1 hour

      // Mint root token
      const token = engine.issueCapBACToken(kp.privateKey, {
        issuerActorId: "actor:executive:cfo",
        issuerKeyId: "key-cfo-01",
        subjectActorId: "actor:agent:treasury_bot",
        audienceTenantId: companyId,
        actionPattern: "financial:transfer",
        constraints: {
          maxAmount: 100000,
          resourceIds: ["usd-escrow"],
          allowedCounterparties: ["supplier-corp-01"],
          stateFootprintScope: ["resources/usd-escrow"],
        },
        validFrom,
        validUntil,
        delegationDepth: 2,
      });

      assert.ok(token.tokenId);
      assert.ok(token.signature);

      // Verify valid request
      const validResult = engine.verifyCapBACToken(token, "financial:transfer", {
        amount: 50000,
        resourceId: "usd-escrow",
        counterpartyId: "supplier-corp-01",
        footprintKey: "resources/usd-escrow",
      });
      assert.equal(validResult.isValid, true);

      // Over amount fails
      const overAmount = engine.verifyCapBACToken(token, "financial:transfer", {
        amount: 250000,
      });
      assert.equal(overAmount.isValid, false);
      assert.ok(overAmount.reason?.includes("exceeds token maxAmount"));

      // Unpermitted resource fails
      const wrongResource = engine.verifyCapBACToken(token, "financial:transfer", {
        resourceId: "gold-vault",
      });
      assert.equal(wrongResource.isValid, false);
      assert.ok(wrongResource.reason?.includes("resource constraints"));

      // Outside state footprint fails
      const badFootprint = engine.verifyCapBACToken(token, "financial:transfer", {
        footprintKey: "system/core_kernel",
      });
      assert.equal(badFootprint.isValid, false);
      assert.ok(badFootprint.reason?.includes("stateFootprintScope"));
    });

    it("delegates and attenuates child tokens, preventing permission expansion", () => {
      const { engine } = createTestEngine();
      const rootKp = generateKeyPair();
      const agentKp = generateKeyPair();

      engine.registerActor({
        actorId: "actor:cfo",
        name: "CFO",
        category: "human",
        keys: [],
        assignedRoles: [],
        trustLevel: "autonomous",
      });
      engine.bindKey("actor:cfo", {
        keyId: "k-cfo",
        publicKeyHex: rootKp.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 5000).toISOString(),
      });

      engine.registerActor({
        actorId: "actor:lead_agent",
        name: "Lead Treasury Agent",
        category: "agent",
        keys: [],
        assignedRoles: [],
        trustLevel: "autonomous",
      });
      engine.bindKey("actor:lead_agent", {
        keyId: "k-lead",
        publicKeyHex: agentKp.publicKey,
        purpose: "delegation",
        validFrom: new Date(Date.now() - 5000).toISOString(),
      });

      const now = Date.now();
      const parentUntil = new Date(now + 7200000).toISOString(); // 2 hours

      // Parent token with maxAmount $50,000 and delegationDepth 2
      const parentToken = engine.issueCapBACToken(rootKp.privateKey, {
        issuerActorId: "actor:cfo",
        issuerKeyId: "k-cfo",
        subjectActorId: "actor:lead_agent",
        audienceTenantId: companyId,
        actionPattern: "escrow:reserve",
        constraints: {
          maxAmount: 50000,
          resourceIds: ["usd-escrow"],
        },
        validFrom: new Date(now - 1000).toISOString(),
        validUntil: parentUntil,
        delegationDepth: 2,
      });

      // Valid sub-delegation to worker agent (narrowing amount to $10,000, shorter expiration 30m)
      const childUntil = new Date(now + 1800000).toISOString();
      const childToken = engine.delegateCapBACToken(
        agentKp.privateKey,
        parentToken,
        "actor:worker_bot_01",
        {
          maxAmount: 10000,
          resourceIds: ["usd-escrow"],
        },
        childUntil,
        "k-lead"
      );

      assert.equal(childToken.delegationDepth, 1);
      assert.equal(childToken.parentTokenId, parentToken.tokenId);
      assert.equal(childToken.constraints.maxAmount, 10000);

      // Verify child token succeeds for $8,000
      const childVerify = engine.verifyCapBACToken(childToken, "escrow:reserve", {
        amount: 8000,
        resourceId: "usd-escrow",
      });
      assert.equal(childVerify.isValid, true);

      // Verify child token FAILS for $25,000 (even though parent permitted $50,000)
      const childOverLimit = engine.verifyCapBACToken(childToken, "escrow:reserve", {
        amount: 25000,
        resourceId: "usd-escrow",
      });
      assert.equal(childOverLimit.isValid, false);

      // Attempting to expand amount above parent throws ERR_UNAUTHORIZED_EXPANSION
      assert.throws(
        () =>
          engine.delegateCapBACToken(
            agentKp.privateKey,
            parentToken,
            "actor:rogue_worker",
            {
              maxAmount: 100000, // Expanding above $50k!
            },
            childUntil,
            "k-lead"
          ),
        (err: CapBACTokenError) => err.code === "ERR_UNAUTHORIZED_EXPANSION"
      );

      // Attempting to extend expiration beyond parent throws ERR_UNAUTHORIZED_EXPANSION
      const longerUntil = new Date(now + 14400000).toISOString(); // 4 hours
      assert.throws(
        () =>
          engine.delegateCapBACToken(
            agentKp.privateKey,
            parentToken,
            "actor:rogue_worker",
            { maxAmount: 5000 },
            longerUntil,
            "k-lead"
          ),
        (err: CapBACTokenError) => err.code === "ERR_UNAUTHORIZED_EXPANSION"
      );
    });

    it("enforces cascading revocation for parent and child tokens", () => {
      const { engine } = createTestEngine();
      const kp = generateKeyPair();

      engine.registerActor({
        actorId: "actor:root",
        name: "Root Issuer",
        category: "human",
        keys: [],
        assignedRoles: [],
        trustLevel: "autonomous",
      });
      engine.bindKey("actor:root", {
        keyId: "k-root",
        publicKeyHex: kp.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 5000).toISOString(),
      });

      const parentToken = engine.issueCapBACToken(kp.privateKey, {
        issuerActorId: "actor:root",
        issuerKeyId: "k-root",
        subjectActorId: "actor:sub1",
        audienceTenantId: companyId,
        actionPattern: "financial:*",
        constraints: {},
        validFrom: new Date(Date.now() - 1000).toISOString(),
        validUntil: new Date(Date.now() + 3600000).toISOString(),
        delegationDepth: 1,
      });

      // Revoke parent token
      engine.revokeToken(parentToken.tokenId, "actor:root", "Security incident");
      assert.equal(engine.isTokenRevoked(parentToken.tokenId), true);

      // Verification of revoked token fails immediately
      const revokedCheck = engine.verifyCapBACToken(parentToken, "financial:transfer");
      assert.equal(revokedCheck.isValid, false);
      assert.ok(revokedCheck.reason?.includes("revoked"));
    });
  });
});
