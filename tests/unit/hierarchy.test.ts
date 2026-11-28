import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
  HierarchyEngine,
  HierarchyScope,
  CreateWorkspaceInput,
  CreateProjectInput,
  buildStatePath,
  parseStatePath,
  isPathInScope,
  assertNoPathTraversal,
  checkStatePathIsolation,
  HierarchyNotFoundError,
  HierarchyValidationError,
  HierarchyConflictError,
  RoleAttenuationViolationError,
  HierarchyQuotaEngine,
  CapBACAttenuationEngine,
  ScopedHierarchyEventBus,
} from "../../src/lib/hierarchy";
import { RoleGraph } from "../../src/lib/identity/role-graph";
import {
  ResourceExhaustedError,
  InvariantViolationError,
} from "../../src/lib/kernel/errors";
import { CONSERVATION_EPSILON } from "../../src/lib/runtime/invariants";
import { runtimeService } from "../../src/lib/runtime-service";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";

describe("Phase 1: Core Hierarchy Engine, Scoping Containers & Data Models", () => {
  const companyId = "company-test-hierarchy";
  let hierarchy: HierarchyEngine;
  let roleGraph: RoleGraph;

  beforeEach(() => {
    roleGraph = new RoleGraph(companyId);

    // Setup standard test roles in roleGraph
    roleGraph.defineRole({
      roleId: "role:workspace:owner",
      displayName: "Workspace Owner",
      description: "Full control over workspace",
      inheritsFrom: [],
      permittedActions: ["*"],
    });

    roleGraph.defineRole({
      roleId: "role:finance:settlement_clerk",
      displayName: "Settlement Clerk",
      description: "Escrow settlement clerk",
      inheritsFrom: [],
      permittedActions: ["settlement:*"],
      maxAutonomousLimit: 20000,
    });

    roleGraph.defineRole({
      roleId: "role:finance:director",
      displayName: "Finance Director",
      description: "Financial management and escrow",
      inheritsFrom: ["role:finance:settlement_clerk"],
      permittedActions: ["financial:*", "escrow:*"],
      maxAutonomousLimit: 50000,
    });

    roleGraph.defineRole({
      roleId: "role:logistics:dispatcher",
      displayName: "Logistics Dispatcher",
      description: "Vessel route planning",
      inheritsFrom: [],
      permittedActions: ["dispatch:*", "telemetry:*"],
      maxAutonomousLimit: 10000,
    });

    hierarchy = new HierarchyEngine(companyId, {
      identity: { roleGraph } as any,
    });
  });

  // ──────────────────────────────────────────────────────────
  // 1. Container Schema, Life Cycle & Nesting
  // ──────────────────────────────────────────────────────────
  describe("1. Container Schemas, Life Cycle & Nesting", () => {
    it("should successfully create a Workspace and retrieve it by ID and Slug", () => {
      const input: CreateWorkspaceInput = {
        name: "North Sea Logistics",
        slug: "north-sea-ops",
        description: "Maritime operations in the North Sea region",
      };

      const ws = hierarchy.createWorkspace(input);

      assert.equal(ws.id, "ws-north-sea-ops");
      assert.equal(ws.companyId, companyId);
      assert.equal(ws.name, "North Sea Logistics");
      assert.equal(ws.slug, "north-sea-ops");
      assert.equal(ws.status, "active");
      assert.ok(ws.createdAt);

      const retrievedById = hierarchy.getWorkspace(ws.id);
      assert.deepEqual(retrievedById, ws);

      const retrievedBySlug = hierarchy.getWorkspaceBySlug("north-sea-ops");
      assert.deepEqual(retrievedBySlug, ws);
    });

    it("should reject creating a Workspace with an empty name or invalid input", () => {
      assert.throws(
        () => hierarchy.createWorkspace({ name: "   " }),
        (err: unknown) => err instanceof HierarchyValidationError
      );
    });

    it("should reject duplicate Workspace slugs within the same company", () => {
      hierarchy.createWorkspace({ name: "EMEA Division", slug: "emea" });

      assert.throws(
        () => hierarchy.createWorkspace({ name: "Another EMEA", slug: "emea" }),
        (err: unknown) => err instanceof HierarchyConflictError
      );
    });

    it("should create a Project nested under an existing Workspace with default Discord channels", () => {
      const ws = hierarchy.createWorkspace({ name: "Fleet Division", slug: "fleet" });

      const project = hierarchy.createProject({
        workspaceId: ws.id,
        name: "Baltic Route Optimization",
        slug: "baltic-opt",
        description: "Speed & fuel optimization for Baltic bulk carriers",
      });

      assert.equal(project.id, "proj-baltic-opt");
      assert.equal(project.workspaceId, ws.id);
      assert.equal(project.companyId, companyId);
      assert.equal(project.slug, "baltic-opt");
      assert.equal(project.health, "healthy");
      assert.equal(project.status, "active");

      // Verify Discord-style configured channels
      assert.equal(project.channels.length, 7);
      assert.equal(project.channels[0].slug, "mission-control");
      assert.equal(project.channels[1].slug, "resources-budget");
      assert.equal(project.channels[2].slug, "agent-operations");
      assert.equal(project.channels[3].slug, "commitments-slas");
      assert.equal(project.channels[4].slug, "files");
      assert.equal(project.channels[5].slug, "team-access");
      assert.equal(project.channels[6].slug, "channel-settings");
    });

    it("should reject creating an orphaned Project when parent Workspace does not exist", () => {
      assert.throws(
        () =>
          hierarchy.createProject({
            workspaceId: "ws-non-existent",
            name: "Orphaned Expedition",
            slug: "orphaned",
          }),
        (err: unknown) =>
          err instanceof HierarchyNotFoundError && err.entityType === "Parent workspace"
      );
    });

    it("should reject duplicate Project slugs within the same Workspace", () => {
      const ws = hierarchy.createWorkspace({ name: "Operations", slug: "ops" });

      hierarchy.createProject({
        workspaceId: ws.id,
        name: "Route A",
        slug: "route-a",
      });

      assert.throws(
        () =>
          hierarchy.createProject({
            workspaceId: ws.id,
            name: "Duplicate Route A",
            slug: "route-a",
          }),
        (err: unknown) => err instanceof HierarchyConflictError
      );
    });

    it("should allow identical Project slugs under DIFFERENT Workspaces", () => {
      const ws1 = hierarchy.createWorkspace({ name: "West Coast", slug: "west" });
      const ws2 = hierarchy.createWorkspace({ name: "East Coast", slug: "east" });

      const p1 = hierarchy.createProject({
        id: "proj-west-route",
        workspaceId: ws1.id,
        name: "Route Alpha",
        slug: "route-alpha",
      });

      const p2 = hierarchy.createProject({
        id: "proj-east-route",
        workspaceId: ws2.id,
        name: "Route Alpha",
        slug: "route-alpha",
      });

      assert.equal(p1.slug, "route-alpha");
      assert.equal(p2.slug, "route-alpha");
      assert.notEqual(p1.id, p2.id);
      assert.notEqual(p1.workspaceId, p2.workspaceId);
    });

    it("should update and delete Workspaces and cascade project deletions", () => {
      const ws = hierarchy.createWorkspace({ name: "Deletable Unit", slug: "deletable" });
      const proj = hierarchy.createProject({
        workspaceId: ws.id,
        name: "Sub Task",
        slug: "sub-task",
      });

      const updated = hierarchy.updateWorkspace(ws.id, {
        description: "Updated description",
        status: "standby",
      });
      assert.equal(updated.description, "Updated description");
      assert.equal(updated.status, "standby");

      hierarchy.deleteWorkspace(ws.id);
      assert.equal(hierarchy.getWorkspace(ws.id), undefined);
      assert.equal(hierarchy.getProject(proj.id), undefined);
    });
  });

  // ──────────────────────────────────────────────────────────
  // 2. Namespaced State Paths & Boundary Isolation
  // ──────────────────────────────────────────────────────────
  describe("2. Namespaced State Paths & Boundary Isolation", () => {
    it("should build canonical state paths conforming to workspaces/{wsId}/projects/{projId}/...", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-emea" };
      const projScope: HierarchyScope = {
        level: "project",
        companyId,
        workspaceId: "ws-emea",
        projectId: "proj-route-1",
      };

      assert.equal(
        buildStatePath(companyScope, "treasury/balance"),
        `companies/${companyId}/treasury/balance`
      );
      assert.equal(
        buildStatePath(wsScope, "allocations/h100"),
        "workspaces/ws-emea/allocations/h100"
      );
      assert.equal(
        buildStatePath(projScope, "escrow/settlements/inv-101"),
        "workspaces/ws-emea/projects/proj-route-1/escrow/settlements/inv-101"
      );
    });

    it("should parse state paths accurately into hierarchy coordinates", () => {
      const projPath = "workspaces/ws-emea/projects/proj-route-1/escrow/settlements/inv-101";
      const parsedProj = parseStatePath(projPath);
      assert.equal(parsedProj.level, "project");
      assert.equal(parsedProj.workspaceId, "ws-emea");
      assert.equal(parsedProj.projectId, "proj-route-1");
      assert.equal(parsedProj.subpath, "escrow/settlements/inv-101");

      const wsPath = "workspaces/ws-fleet/telematics/vessels";
      const parsedWs = parseStatePath(wsPath);
      assert.equal(parsedWs.level, "workspace");
      assert.equal(parsedWs.workspaceId, "ws-fleet");
      assert.equal(parsedWs.subpath, "telematics/vessels");
    });

    it("should strictly reject directory traversal attacks (..), null bytes, and backslashes", () => {
      assert.throws(
        () => assertNoPathTraversal("workspaces/ws-1/../../etc/passwd"),
        (err: unknown) => err instanceof HierarchyValidationError
      );
      assert.throws(
        () => assertNoPathTraversal("workspaces/ws-1/\0/evil"),
        (err: unknown) => err instanceof HierarchyValidationError
      );
      assert.throws(
        () => assertNoPathTraversal("workspaces\\ws-1\\projects"),
        (err: unknown) => err instanceof HierarchyValidationError
      );
    });

    it("should evaluate container boundary containment correctly (isPathInScope)", () => {
      const projScope: HierarchyScope = {
        level: "project",
        companyId,
        workspaceId: "ws-alpha",
        projectId: "proj-alpha-1",
      };
      const wsScope: HierarchyScope = {
        level: "workspace",
        companyId,
        workspaceId: "ws-alpha",
      };
      const siblingProjScope: HierarchyScope = {
        level: "project",
        companyId,
        workspaceId: "ws-alpha",
        projectId: "proj-alpha-2",
      };
      const otherWsScope: HierarchyScope = {
        level: "workspace",
        companyId,
        workspaceId: "ws-beta",
      };

      const pathInProj1 = "workspaces/ws-alpha/projects/proj-alpha-1/telemetry/reading-01";

      // Contained in proj-alpha-1: true
      assert.equal(isPathInScope(pathInProj1, projScope), true);
      // Contained in parent workspace ws-alpha: true
      assert.equal(isPathInScope(pathInProj1, wsScope), true);
      // Contained in sibling proj-alpha-2: false
      assert.equal(isPathInScope(pathInProj1, siblingProjScope), false);
      // Contained in other workspace ws-beta: false
      assert.equal(isPathInScope(pathInProj1, otherWsScope), false);
    });

    it("should guarantee State Footprint OCC disjointness across separate projects (arXiv:2610.03140)", () => {
      const p1Path = "workspaces/ws-1/projects/proj-1/resources/gpu-pool";
      const p2Path = "workspaces/ws-1/projects/proj-2/resources/gpu-pool";
      const ws2Path = "workspaces/ws-2/projects/proj-1/resources/gpu-pool";

      // Paths in sibling projects or different workspaces are strictly disjoint
      assert.equal(checkStatePathIsolation(p1Path, p2Path), true);
      assert.equal(checkStatePathIsolation(p1Path, ws2Path), true);
      // Identical path is not isolated
      assert.equal(checkStatePathIsolation(p1Path, p1Path), false);
    });

    it("should write and read isolated state through HierarchyEngine", () => {
      const projScopeA: HierarchyScope = {
        level: "project",
        companyId,
        workspaceId: "ws-1",
        projectId: "proj-1",
      };
      const projScopeB: HierarchyScope = {
        level: "project",
        companyId,
        workspaceId: "ws-1",
        projectId: "proj-2",
      };

      hierarchy.setState(projScopeA, "config/mode", { active: true });
      hierarchy.setState(projScopeB, "config/mode", { active: false });

      assert.deepEqual(hierarchy.getState(projScopeA, "config/mode"), { active: true });
      assert.deepEqual(hierarchy.getState(projScopeB, "config/mode"), { active: false });

      const keysA = hierarchy.listStateKeys(projScopeA);
      assert.ok(keysA.includes("workspaces/ws-1/projects/proj-1/config/mode"));
      assert.ok(!keysA.includes("workspaces/ws-1/projects/proj-2/config/mode"));
    });
  });

  // ──────────────────────────────────────────────────────────
  // 3. Scoped Resource Quotas & Conservation Law
  // ──────────────────────────────────────────────────────────
  describe("3. Scoped Resource Quotas & Conservation Laws (|C_tot - (C_avail + C_res)| <= 10^-9)", () => {
    let quotaEngine: HierarchyQuotaEngine;

    beforeEach(() => {
      quotaEngine = hierarchy.quotaEngine;
      // Seed root company resource: 100,000 USD
      quotaEngine.registerCompanyResource("usd-escrow", "USD Escrow", "USD", 100000);
      quotaEngine.registerCompanyResource("h100-hours", "H100 Hours", "hours", 1000);
    });

    it("should carve out capacity Company -> Workspace preserving conservation invariants", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-fleet" };

      const wsAlloc = quotaEngine.allocateQuota({
        parentScope: companyScope,
        targetScope: wsScope,
        resourceId: "usd-escrow",
        amount: 35000,
      });

      // Child (Workspace) verification
      assert.equal(wsAlloc.totalCapacity, 35000);
      assert.equal(wsAlloc.availableCapacity, 35000);
      assert.equal(wsAlloc.reservedCapacity, 0);
      assert.ok(Math.abs(wsAlloc.totalCapacity - (wsAlloc.availableCapacity + wsAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);

      // Parent (Company) verification
      const companyAlloc = quotaEngine.getScopedResource(companyScope, "usd-escrow")!;
      assert.equal(companyAlloc.totalCapacity, 100000);
      assert.equal(companyAlloc.availableCapacity, 65000);
      assert.equal(companyAlloc.reservedCapacity, 35000);
      assert.equal(companyAlloc.allocatedToChildren, 35000);
      assert.ok(Math.abs(companyAlloc.totalCapacity - (companyAlloc.availableCapacity + companyAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);

      assert.equal(quotaEngine.verifyHierarchyConservation("usd-escrow"), true);
    });

    it("should carve out capacity Workspace -> Project preserving conservation invariants", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-fleet" };
      const projScope: HierarchyScope = {
        level: "project",
        companyId,
        workspaceId: "ws-fleet",
        projectId: "proj-settlement",
      };

      // 1. Company -> Workspace: 40,000
      quotaEngine.allocateQuota({
        parentScope: companyScope,
        targetScope: wsScope,
        resourceId: "usd-escrow",
        amount: 40000,
      });

      // 2. Workspace -> Project: 15,000
      const projAlloc = quotaEngine.allocateQuota({
        parentScope: wsScope,
        targetScope: projScope,
        resourceId: "usd-escrow",
        amount: 15000,
      });

      // Project verification
      assert.equal(projAlloc.totalCapacity, 15000);
      assert.equal(projAlloc.availableCapacity, 15000);
      assert.equal(projAlloc.reservedCapacity, 0);

      // Workspace verification
      const wsAlloc = quotaEngine.getScopedResource(wsScope, "usd-escrow")!;
      assert.equal(wsAlloc.totalCapacity, 40000);
      assert.equal(wsAlloc.availableCapacity, 25000);
      assert.equal(wsAlloc.reservedCapacity, 15000);
      assert.equal(wsAlloc.allocatedToChildren, 15000);

      assert.ok(Math.abs(wsAlloc.totalCapacity - (wsAlloc.availableCapacity + wsAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);
      assert.ok(Math.abs(projAlloc.totalCapacity - (projAlloc.availableCapacity + projAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);
      assert.equal(quotaEngine.verifyHierarchyConservation(), true);
    });

    it("should reject allocation when requested amount exceeds parent available capacity", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-greedy" };

      assert.throws(
        () =>
          quotaEngine.allocateQuota({
            parentScope: companyScope,
            targetScope: wsScope,
            resourceId: "usd-escrow",
            amount: 150000, // Total available is only 100,000
          }),
        (err: unknown) =>
          err instanceof ResourceExhaustedError &&
          err.requestedAmount === 150000 &&
          err.availableCapacity === 100000
      );
    });

    it("should allow exact allocation exhausting parent available capacity to 0", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-exact" };

      const wsAlloc = quotaEngine.allocateQuota({
        parentScope: companyScope,
        targetScope: wsScope,
        resourceId: "usd-escrow",
        amount: 100000,
      });

      assert.equal(wsAlloc.availableCapacity, 100000);

      const companyAlloc = quotaEngine.getScopedResource(companyScope, "usd-escrow")!;
      assert.equal(companyAlloc.availableCapacity, 0);
      assert.equal(companyAlloc.reservedCapacity, 100000);
      assert.ok(Math.abs(companyAlloc.totalCapacity - (companyAlloc.availableCapacity + companyAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);
    });

    it("should reject invalid allocation amounts (negative, zero, NaN, Infinity)", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-1" };

      assert.throws(
        () => quotaEngine.allocateQuota({ parentScope: companyScope, targetScope: wsScope, resourceId: "usd-escrow", amount: -500 }),
        (err: unknown) => err instanceof InvariantViolationError
      );
      assert.throws(
        () => quotaEngine.allocateQuota({ parentScope: companyScope, targetScope: wsScope, resourceId: "usd-escrow", amount: 0 }),
        (err: unknown) => err instanceof InvariantViolationError
      );
      assert.throws(
        () => quotaEngine.allocateQuota({ parentScope: companyScope, targetScope: wsScope, resourceId: "usd-escrow", amount: NaN }),
        (err: unknown) => err instanceof InvariantViolationError
      );
      assert.throws(
        () => quotaEngine.allocateQuota({ parentScope: companyScope, targetScope: wsScope, resourceId: "usd-escrow", amount: Infinity }),
        (err: unknown) => err instanceof InvariantViolationError
      );
    });

    it("should reclaim unused quota from child back to parent pool preserving conservation", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-reclaim" };

      quotaEngine.allocateQuota({
        parentScope: companyScope,
        targetScope: wsScope,
        resourceId: "usd-escrow",
        amount: 50000,
      });

      // Reclaim 20,000 back to company
      quotaEngine.reclaimQuota({
        parentScope: companyScope,
        targetScope: wsScope,
        resourceId: "usd-escrow",
        amount: 20000,
      });

      const wsAlloc = quotaEngine.getScopedResource(wsScope, "usd-escrow")!;
      assert.equal(wsAlloc.totalCapacity, 30000);
      assert.equal(wsAlloc.availableCapacity, 30000);
      assert.equal(wsAlloc.reservedCapacity, 0);

      const companyAlloc = quotaEngine.getScopedResource(companyScope, "usd-escrow")!;
      assert.equal(companyAlloc.availableCapacity, 70000);
      assert.equal(companyAlloc.reservedCapacity, 30000);

      assert.ok(Math.abs(wsAlloc.totalCapacity - (wsAlloc.availableCapacity + wsAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);
      assert.ok(Math.abs(companyAlloc.totalCapacity - (companyAlloc.availableCapacity + companyAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);
    });

    it("should reject reclaiming capacity locked in active child reservations", () => {
      const companyScope: HierarchyScope = { level: "company", companyId };
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-locked" };

      quotaEngine.allocateQuota({
        parentScope: companyScope,
        targetScope: wsScope,
        resourceId: "usd-escrow",
        amount: 30000,
      });

      // Lock 25,000 in a scoped reservation
      quotaEngine.reserveScopedCapacity({
        scope: wsScope,
        resourceId: "usd-escrow",
        amount: 25000,
        operationId: "op-lock-1",
      });

      // Available capacity is only 5,000. Reclaiming 10,000 must fail.
      assert.throws(
        () =>
          quotaEngine.reclaimQuota({
            parentScope: companyScope,
            targetScope: wsScope,
            resourceId: "usd-escrow",
            amount: 10000,
          }),
        (err: unknown) =>
          err instanceof ResourceExhaustedError && err.availableCapacity === 5000
      );
    });

    it("should reserve and release capacity within container scope preserving conservation", () => {
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-ops" };
      quotaEngine.allocateQuota({
        parentScope: { level: "company", companyId },
        targetScope: wsScope,
        resourceId: "h100-hours",
        amount: 200,
      });

      const res = quotaEngine.reserveScopedCapacity({
        scope: wsScope,
        resourceId: "h100-hours",
        amount: 75,
        operationId: "op-inference-1",
      });

      let wsAlloc = quotaEngine.getScopedResource(wsScope, "h100-hours")!;
      assert.equal(wsAlloc.availableCapacity, 125);
      assert.equal(wsAlloc.reservedCapacity, 75);
      assert.ok(Math.abs(wsAlloc.totalCapacity - (wsAlloc.availableCapacity + wsAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);

      // Release reservation
      quotaEngine.releaseScopedCapacity({
        scope: wsScope,
        resourceId: "h100-hours",
        reservationId: res.reservationId,
        amount: 75,
      });

      wsAlloc = quotaEngine.getScopedResource(wsScope, "h100-hours")!;
      assert.equal(wsAlloc.availableCapacity, 200);
      assert.equal(wsAlloc.reservedCapacity, 0);
      assert.ok(Math.abs(wsAlloc.totalCapacity - (wsAlloc.availableCapacity + wsAlloc.reservedCapacity)) <= CONSERVATION_EPSILON);
    });
  });

  // ──────────────────────────────────────────────────────────
  // 4. CapBAC Role Scoping & Attenuation Invariant
  // ──────────────────────────────────────────────────────────
  describe("4. CapBAC Role Scoping & Monotonic Attenuation Invariant", () => {
    let attenuationEngine: CapBACAttenuationEngine;
    const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-emea" };
    const projScope: HierarchyScope = {
      level: "project",
      companyId,
      workspaceId: "ws-emea",
      projectId: "proj-1",
    };

    beforeEach(() => {
      attenuationEngine = hierarchy.attenuationEngine;
    });

    it("should bind a role at Workspace level and an attenuated role at Project level", () => {
      // 1. Bind Finance Director at Workspace level (Limit $50,000, actions: financial:*, escrow:*, settlement:*)
      attenuationEngine.bindRole({
        actorId: "actor:user:sarah",
        scope: wsScope,
        roleId: "role:finance:director",
        maxAutonomousLimit: 50000,
      });

      // 2. Bind Settlement Clerk at Project level (Limit $20,000, actions: settlement:*)
      const projBinding = attenuationEngine.bindRole({
        actorId: "actor:user:sarah",
        scope: projScope,
        roleId: "role:finance:settlement_clerk",
        maxAutonomousLimit: 20000,
      });

      assert.equal(projBinding.actorId, "actor:user:sarah");
      assert.equal(projBinding.roleId, "role:finance:settlement_clerk");
      assert.equal(projBinding.maxAutonomousLimit, 20000);

      // Verify permission evaluations
      assert.equal(
        attenuationEngine.isActionPermitted("actor:user:sarah", "settlement:post", projScope),
        true
      );
      // financial:wire_transfer was permitted at workspace, but NOT in settlement_clerk project role
      assert.equal(
        attenuationEngine.isActionPermitted("actor:user:sarah", "financial:wire_transfer", projScope),
        false
      );
    });

    it("should REJECT Project role binding if actor has NO role in parent Workspace", () => {
      assert.throws(
        () =>
          attenuationEngine.bindRole({
            actorId: "actor:user:unauthorized",
            scope: projScope,
            roleId: "role:finance:settlement_clerk",
          }),
        (err: unknown) =>
          err instanceof RoleAttenuationViolationError &&
          err.code === "ERR_ROLE_ATTENUATION_VIOLATION" &&
          err.message.includes("has no role bindings in parent workspace")
      );
    });

    it("should REJECT Project role binding if Project actions EXCEED parent Workspace authority", () => {
      // Actor is only a Logistics Dispatcher at Workspace (dispatch:*, telemetry:*)
      attenuationEngine.bindRole({
        actorId: "actor:user:bob",
        scope: wsScope,
        roleId: "role:logistics:dispatcher",
      });

      // Attempt to assign Finance role at Project level (exceeds dispatch/telemetry)
      assert.throws(
        () =>
          attenuationEngine.bindRole({
            actorId: "actor:user:bob",
            scope: projScope,
            roleId: "role:finance:settlement_clerk",
          }),
        (err: unknown) =>
          err instanceof RoleAttenuationViolationError &&
          err.code === "ERR_ROLE_ATTENUATION_VIOLATION" &&
          err.message.includes("exceeding parent workspace authority")
      );
    });

    it("should REJECT Project role binding if Project autonomous spending limit exceeds Workspace limit", () => {
      attenuationEngine.bindRole({
        actorId: "actor:user:alice",
        scope: wsScope,
        roleId: "role:finance:director",
        maxAutonomousLimit: 30000, // Capped at $30,000 in workspace
      });

      // Attempt to bind project role with $40,000 limit
      assert.throws(
        () =>
          attenuationEngine.bindRole({
            actorId: "actor:user:alice",
            scope: projScope,
            roleId: "role:finance:settlement_clerk",
            maxAutonomousLimit: 40000,
          }),
        (err: unknown) =>
          err instanceof RoleAttenuationViolationError &&
          err.message.includes("exceeds parent workspace limit")
      );
    });

    it("should REJECT Project role binding if validity timestamp exceeds Workspace validity", () => {
      const wsExpiry = new Date(Date.now() + 1000 * 60 * 60).toISOString(); // 1 hour
      const projExpiry = new Date(Date.now() + 1000 * 60 * 120).toISOString(); // 2 hours

      attenuationEngine.bindRole({
        actorId: "actor:user:tim",
        scope: wsScope,
        roleId: "role:finance:director",
        validUntil: wsExpiry,
      });

      assert.throws(
        () =>
          attenuationEngine.bindRole({
            actorId: "actor:user:tim",
            scope: projScope,
            roleId: "role:finance:settlement_clerk",
            validUntil: projExpiry,
          }),
        (err: unknown) =>
          err instanceof RoleAttenuationViolationError &&
          err.message.includes("exceeds parent workspace validity")
      );
    });

    it("should allow Project role if actor has full wildcard role in parent Workspace", () => {
      attenuationEngine.bindRole({
        actorId: "actor:user:admin",
        scope: wsScope,
        roleId: "role:workspace:owner", // permits "*"
      });

      const binding = attenuationEngine.bindRole({
        actorId: "actor:user:admin",
        scope: projScope,
        roleId: "role:logistics:dispatcher",
        maxAutonomousLimit: 10000,
      });

      assert.equal(binding.roleId, "role:logistics:dispatcher");
      assert.equal(
        attenuationEngine.isActionPermitted("actor:user:admin", "dispatch:vessel:reroute", projScope),
        true
      );
    });

    it("should enforce explicit denied actions over permitted actions", () => {
      attenuationEngine.bindRole({
        actorId: "actor:user:charlie",
        scope: wsScope,
        roleId: "role:finance:director",
      });

      // Bind at project with explicit deny on wire transfers
      attenuationEngine.bindRole({
        actorId: "actor:user:charlie",
        scope: projScope,
        roleId: "role:finance:settlement_clerk",
        deniedActions: ["settlement:wire_transfer"],
      });

      assert.equal(
        attenuationEngine.isActionPermitted("actor:user:charlie", "settlement:post", projScope),
        true
      );
      assert.equal(
        attenuationEngine.isActionPermitted("actor:user:charlie", "settlement:wire_transfer", projScope),
        false
      );
    });
  });

  // ──────────────────────────────────────────────────────────
  // 5. Container Event Streams & Scoped Routing
  // ──────────────────────────────────────────────────────────
  describe("5. Container Event Streams & Scoped Routing", () => {
    let eventBus: ScopedHierarchyEventBus;

    beforeEach(() => {
      eventBus = hierarchy.scopedEventBus;
    });

    it("should route events strictly to subscribers based on container scope", () => {
      const receivedCompany: string[] = [];
      const receivedWsFleet: string[] = [];
      const receivedProjSettlement: string[] = [];
      const receivedWsEmea: string[] = [];

      // Subscriber 1: Company Atlas
      eventBus.subscribe({ companyId }, (e) => {
        receivedCompany.push(e.eventId);
      });

      // Subscriber 2: Workspace Fleet
      eventBus.subscribe({ companyId, workspaceId: "ws-fleet" }, (e) => {
        receivedWsFleet.push(e.eventId);
      });

      // Subscriber 3: Project Settlement (under ws-fleet)
      eventBus.subscribe(
        { companyId, workspaceId: "ws-fleet", projectId: "proj-settlement" },
        (e) => {
          receivedProjSettlement.push(e.eventId);
        }
      );

      // Subscriber 4: Workspace EMEA
      eventBus.subscribe({ companyId, workspaceId: "ws-emea" }, (e) => {
        receivedWsEmea.push(e.eventId);
      });

      // ── Event 1: Emitted in ws-fleet / proj-settlement ──
      eventBus.emit({
        eventId: "evt-1",
        type: "escrow_settled",
        companyId,
        workspaceId: "ws-fleet",
        projectId: "proj-settlement",
        timestamp: new Date().toISOString(),
        payload: { amount: 5000 },
      });

      assert.ok(receivedCompany.includes("evt-1"));
      assert.ok(receivedWsFleet.includes("evt-1"));
      assert.ok(receivedProjSettlement.includes("evt-1"));
      assert.ok(!receivedWsEmea.includes("evt-1"), "EMEA workspace must not receive Fleet events");

      // ── Event 2: Emitted in ws-fleet (workspace level, no projectId) ──
      eventBus.emit({
        eventId: "evt-2",
        type: "fleet_status_update",
        companyId,
        workspaceId: "ws-fleet",
        timestamp: new Date().toISOString(),
        payload: { activeVessels: 12 },
      });

      assert.ok(receivedCompany.includes("evt-2"));
      assert.ok(receivedWsFleet.includes("evt-2"));
      assert.ok(!receivedProjSettlement.includes("evt-2"), "Project listener must NOT receive generic workspace events");
      assert.ok(!receivedWsEmea.includes("evt-2"));

      // ── Event 3: Emitted in ws-emea ──
      eventBus.emit({
        eventId: "evt-3",
        type: "emea_port_congestion",
        companyId,
        workspaceId: "ws-emea",
        timestamp: new Date().toISOString(),
        payload: { port: "Rotterdam" },
      });

      assert.ok(receivedCompany.includes("evt-3"));
      assert.ok(receivedWsEmea.includes("evt-3"));
      assert.ok(!receivedWsFleet.includes("evt-3"));
      assert.ok(!receivedProjSettlement.includes("evt-3"));
    });

    it("should unsubscribe cleanly when unsubscribe function is invoked", () => {
      let callCount = 0;
      const unsubscribe = eventBus.subscribe({ workspaceId: "ws-test" }, () => {
        callCount++;
      });

      eventBus.emit({
        eventId: "evt-call-1",
        type: "ping",
        companyId,
        workspaceId: "ws-test",
        timestamp: new Date().toISOString(),
        payload: {},
      });
      assert.equal(callCount, 1);

      // Unsubscribe
      unsubscribe();

      eventBus.emit({
        eventId: "evt-call-2",
        type: "ping",
        companyId,
        workspaceId: "ws-test",
        timestamp: new Date().toISOString(),
        payload: {},
      });
      assert.equal(callCount, 1, "Handler should not be called after unsubscribe");
    });
  });

  // ──────────────────────────────────────────────────────────
  // 6. Runtime & Singleton Integration
  // ──────────────────────────────────────────────────────────
  describe("6. Runtime & Singleton Integration", () => {
    it("should have hierarchy engine attached to ManagedCompanyRuntime", () => {
      const runtime = new ManagedCompanyRuntime("company-runtime-test");
      assert.ok(runtime.hierarchy);

      const ws = runtime.createWorkspace({
        name: "Telemetry Division",
        slug: "telemetry",
      });
      assert.equal(ws.slug, "telemetry");
      assert.equal(runtime.getWorkspace(ws.id)?.id, ws.id);
    });

    it("should verify pre-seeded workspaces and projects on runtimeService singleton", () => {
      const workspaces = runtimeService.listWorkspaces();
      assert.ok(workspaces.length >= 3);

      const fleetWs = runtimeService.getWorkspace("ws-fleet-ops");
      assert.ok(fleetWs);
      assert.equal(fleetWs.slug, "fleet-ops");

      const emeaWs = runtimeService.getWorkspace("ws-emea-ops");
      assert.ok(emeaWs);

      const carbonWs = runtimeService.getWorkspace("ws-carbon-intel");
      assert.ok(carbonWs);

      const projects = runtimeService.listProjects();
      assert.ok(projects.length >= 2);

      const settlementProj = runtimeService.getProject("proj-contract-settlement");
      assert.ok(settlementProj);
      assert.equal(settlementProj.workspaceId, "ws-fleet-ops");

      const routeProj = runtimeService.getProject("proj-route-eu");
      assert.ok(routeProj);
      assert.equal(routeProj.workspaceId, "ws-emea-ops");
    });

    it("should verify pre-seeded quotas and CapBAC attenuation on runtimeService", () => {
      const fleetScope: HierarchyScope = {
        level: "workspace",
        companyId: runtimeService.companyId,
        workspaceId: "ws-fleet-ops",
      };
      const settlementScope: HierarchyScope = {
        level: "project",
        companyId: runtimeService.companyId,
        workspaceId: "ws-fleet-ops",
        projectId: "proj-contract-settlement",
      };

      // USD Escrow quota checks
      const fleetAlloc = runtimeService.getScopedResource(fleetScope, "usd-escrow");
      assert.ok(fleetAlloc);
      assert.equal(fleetAlloc.totalCapacity, 50000);
      assert.equal(fleetAlloc.allocatedToChildren, 20000);
      assert.equal(fleetAlloc.availableCapacity, 30000);
      assert.equal(fleetAlloc.reservedCapacity, 20000);

      const settlementAlloc = runtimeService.getScopedResource(settlementScope, "usd-escrow");
      assert.ok(settlementAlloc);
      assert.equal(settlementAlloc.totalCapacity, 20000);
      assert.equal(settlementAlloc.availableCapacity, 20000);

      // Conservation check
      assert.ok(
        Math.abs(fleetAlloc.totalCapacity - (fleetAlloc.availableCapacity + fleetAlloc.reservedCapacity)) <= CONSERVATION_EPSILON
      );
      assert.ok(
        Math.abs(settlementAlloc.totalCapacity - (settlementAlloc.availableCapacity + settlementAlloc.reservedCapacity)) <= CONSERVATION_EPSILON
      );

      // CapBAC permission check for seeded Alex R.
      assert.equal(
        runtimeService.isHierarchyActionPermitted(
          "actor:human:alex_r",
          "supplier_invoice_settlement",
          settlementScope
        ),
        true
      );
    });
  });

  // ──────────────────────────────────────────────────────────
  // 7. Verification Wave 1 Remediations & Security Hardening
  // ──────────────────────────────────────────────────────────
  describe("7. Verification Wave 1 Remediations & Security Hardening", () => {
    describe("7.1 Quota Engine Hardening & Hierarchy Conservation", () => {
      it("should reject allocation when parent container is exhausted (0 available capacity)", () => {
        const engine = new HierarchyQuotaEngine("comp-hardened");
        engine.registerCompanyResource("USD", "Dollar", "USD", 100);
        const comp: HierarchyScope = { level: "company", companyId: "comp-hardened" };
        const ws: HierarchyScope = { level: "workspace", companyId: "comp-hardened", workspaceId: "ws-1" };

        engine.allocateQuota({ parentScope: comp, targetScope: ws, resourceId: "USD", amount: 100 });
        const compAlloc = engine.getScopedResource(comp, "USD");
        assert.equal(compAlloc?.availableCapacity, 0);

        // Attempt allocating 10 when parent is 0
        assert.throws(
          () => engine.allocateQuota({ parentScope: comp, targetScope: ws, resourceId: "USD", amount: 10 }),
          (err: unknown) => err instanceof ResourceExhaustedError
        );

        // Attempt sub-epsilon micro-allocation (1e-10) when parent is 0
        assert.throws(
          () => engine.allocateQuota({ parentScope: comp, targetScope: ws, resourceId: "USD", amount: 1e-10 }),
          (err: unknown) => err instanceof ResourceExhaustedError
        );
      });

      it("should reject cross-workspace quota theft via reclaimQuota", () => {
        const engine = new HierarchyQuotaEngine("comp-hardened");
        engine.registerCompanyResource("USD", "Dollar", "USD", 1000);
        const comp: HierarchyScope = { level: "company", companyId: "comp-hardened" };
        const ws1: HierarchyScope = { level: "workspace", companyId: "comp-hardened", workspaceId: "ws-1" };
        const ws2: HierarchyScope = { level: "workspace", companyId: "comp-hardened", workspaceId: "ws-2" };
        const p2: HierarchyScope = { level: "project", companyId: "comp-hardened", workspaceId: "ws-2", projectId: "p-2" };

        engine.allocateQuota({ parentScope: comp, targetScope: ws1, resourceId: "USD", amount: 500 });
        engine.allocateQuota({ parentScope: comp, targetScope: ws2, resourceId: "USD", amount: 500 });
        engine.allocateQuota({ parentScope: ws2, targetScope: p2, resourceId: "USD", amount: 200 });

        // Workspace 2 attempts to reclaim from peer Workspace 1
        assert.throws(
          () => engine.reclaimQuota({ parentScope: ws2, targetScope: ws1, resourceId: "USD", amount: 100 }),
          (err: unknown) => err instanceof HierarchyValidationError
        );

        // Company attempts to reclaim directly from Project (bypassing intermediate Workspace)
        assert.throws(
          () => engine.reclaimQuota({ parentScope: comp, targetScope: p2, resourceId: "USD", amount: 50 }),
          (err: unknown) => err instanceof HierarchyValidationError
        );

        // Workspace 1 attempts to reclaim from Project 2 (which belongs to Workspace 2)
        assert.throws(
          () => engine.reclaimQuota({ parentScope: ws1, targetScope: p2, resourceId: "USD", amount: 50 }),
          (err: unknown) => err instanceof HierarchyValidationError
        );
      });

      it("should reject project containers acting as parentScope in allocateQuota and reclaimQuota", () => {
        const engine = new HierarchyQuotaEngine("comp-hardened");
        engine.registerCompanyResource("USD", "Dollar", "USD", 1000);
        const comp: HierarchyScope = { level: "company", companyId: "comp-hardened" };
        const ws: HierarchyScope = { level: "workspace", companyId: "comp-hardened", workspaceId: "ws-1" };
        const p1: HierarchyScope = { level: "project", companyId: "comp-hardened", workspaceId: "ws-1", projectId: "p-1" };
        const p2: HierarchyScope = { level: "project", companyId: "comp-hardened", workspaceId: "ws-1", projectId: "p-2" };

        engine.allocateQuota({ parentScope: comp, targetScope: ws, resourceId: "USD", amount: 500 });
        engine.allocateQuota({ parentScope: ws, targetScope: p1, resourceId: "USD", amount: 300 });

        // Project attempts to allocate to another Project
        assert.throws(
          () => engine.allocateQuota({ parentScope: p1, targetScope: p2, resourceId: "USD", amount: 100 }),
          (err: unknown) => err instanceof HierarchyValidationError
        );

        // Project attempts to reclaim from another Project
        assert.throws(
          () => engine.reclaimQuota({ parentScope: p1, targetScope: p2, resourceId: "USD", amount: 50 }),
          (err: unknown) => err instanceof HierarchyValidationError
        );
      });

      it("should strictly validate scope and resource ownership in releaseScopedCapacity", () => {
        const engine = new HierarchyQuotaEngine("comp-hardened");
        engine.registerCompanyResource("USD", "Dollar", "USD", 1000);
        engine.registerCompanyResource("EUR", "Euro", "EUR", 1000);
        const comp: HierarchyScope = { level: "company", companyId: "comp-hardened" };
        const ws1: HierarchyScope = { level: "workspace", companyId: "comp-hardened", workspaceId: "ws-1" };
        const ws2: HierarchyScope = { level: "workspace", companyId: "comp-hardened", workspaceId: "ws-2" };

        engine.allocateQuota({ parentScope: comp, targetScope: ws1, resourceId: "USD", amount: 500 });
        engine.allocateQuota({ parentScope: comp, targetScope: ws2, resourceId: "USD", amount: 500 });
        engine.allocateQuota({ parentScope: comp, targetScope: ws1, resourceId: "EUR", amount: 500 });

        const res1 = engine.reserveScopedCapacity({ scope: ws1, resourceId: "USD", amount: 100, operationId: "op-1" });

        // Rejection 1: Cross-scope release hijacking (WS2 releasing WS1 reservation)
        assert.throws(
          () => engine.releaseScopedCapacity({ scope: ws2, resourceId: "USD", reservationId: res1.reservationId, amount: 100 }),
          (err: unknown) => err instanceof HierarchyValidationError
        );

        // Rejection 2: Wrong resource ID release (releasing USD reservation under EUR)
        assert.throws(
          () => engine.releaseScopedCapacity({ scope: ws1, resourceId: "EUR", reservationId: res1.reservationId, amount: 100 }),
          (err: unknown) => err instanceof HierarchyValidationError
        );

        // Rejection 3: Negative or non-finite release amount
        assert.throws(
          () => engine.releaseScopedCapacity({ scope: ws1, resourceId: "USD", reservationId: res1.reservationId, amount: -50 }),
          (err: unknown) => err instanceof InvariantViolationError
        );
        assert.throws(
          () => engine.releaseScopedCapacity({ scope: ws1, resourceId: "USD", reservationId: res1.reservationId, amount: NaN }),
          (err: unknown) => err instanceof InvariantViolationError
        );

        // Rejection 4: Release amount exceeding reservation amount
        assert.throws(
          () => engine.releaseScopedCapacity({ scope: ws1, resourceId: "USD", reservationId: res1.reservationId, amount: 200 }),
          (err: unknown) => err instanceof InvariantViolationError
        );

        // Successful genuine release
        engine.releaseScopedCapacity({ scope: ws1, resourceId: "USD", reservationId: res1.reservationId, amount: 100 });
        assert.equal(engine.getScopedResource(ws1, "USD")?.availableCapacity, 500);
      });
    });

    describe("7.2 CapBAC Attenuation & Security Hardening", () => {
      let attenuationEngine: CapBACAttenuationEngine;
      let rg: RoleGraph;
      const wsScope: HierarchyScope = { level: "workspace", companyId, workspaceId: "ws-sec" };
      const projScope: HierarchyScope = { level: "project", companyId, workspaceId: "ws-sec", projectId: "proj-sec" };

      beforeEach(() => {
        rg = new RoleGraph(companyId);
        rg.defineRole({
          roleId: "role:leaf:telemetry_reader",
          displayName: "Telemetry Reader Leaf",
          description: "Read-only telemetry leaf without wildcards",
          inheritsFrom: [],
          permittedActions: ["telemetry:read"],
        });
        rg.defineRole({
          roleId: "role:wildcard:telemetry",
          displayName: "Telemetry Wildcard",
          description: "Full telemetry sub-tree wildcard",
          inheritsFrom: [],
          permittedActions: ["telemetry:*"],
        });
        rg.defineRole({
          roleId: "role:viewer:no_limit",
          displayName: "Pure Viewer",
          description: "Viewer with no spending limit defined",
          inheritsFrom: [],
          permittedActions: ["telemetry:read"],
        });
        rg.defineRole({
          roleId: "role:ops:standard",
          displayName: "Operations",
          description: "Standard operations",
          inheritsFrom: [],
          permittedActions: ["ops:execute"],
        });
        attenuationEngine = new CapBACAttenuationEngine(rg);
      });

      it("should reject sub-action wildcard escalation ('telemetry:read:*' vs leaf 'telemetry:read')", () => {
        // Workspace role has ONLY leaf "telemetry:read"
        attenuationEngine.bindRole({
          actorId: "actor:user:attacker",
          scope: wsScope,
          roleId: "role:leaf:telemetry_reader",
        });

        // Proposed project role attempts sub-action wildcard expansion
        assert.throws(
          () =>
            attenuationEngine.bindRole({
              actorId: "actor:user:attacker",
              scope: projScope,
              roleId: "role:leaf:telemetry_reader",
              permittedActions: ["telemetry:read:*"],
            }),
          (err: unknown) =>
            err instanceof RoleAttenuationViolationError &&
            err.message.includes("exceeding parent workspace authority")
        );
      });

      it("should allow sub-action wildcard when workspace role has ancestor wildcard ('telemetry:*')", () => {
        attenuationEngine.bindRole({
          actorId: "actor:user:alice",
          scope: wsScope,
          roleId: "role:wildcard:telemetry",
        });

        const b = attenuationEngine.bindRole({
          actorId: "actor:user:alice",
          scope: projScope,
          roleId: "role:wildcard:telemetry",
          permittedActions: ["telemetry:read:*"],
        });
        assert.ok(b);
        assert.equal(attenuationEngine.isActionPermitted("actor:user:alice", "telemetry:read:sensors", projScope), true);
      });

      it("should enforce spending limit monotonicity when workspace role has no limit (0 authority)", () => {
        attenuationEngine.bindRole({
          actorId: "actor:user:bob",
          scope: wsScope,
          roleId: "role:viewer:no_limit",
        });

        // Bob attempts to grant himself $10,000,000 in child project
        assert.throws(
          () =>
            attenuationEngine.bindRole({
              actorId: "actor:user:bob",
              scope: projScope,
              roleId: "role:viewer:no_limit",
              maxAutonomousLimit: 10000000,
            }),
          (err: unknown) =>
            err instanceof RoleAttenuationViolationError &&
            err.message.includes("exceeds parent workspace limit ($0)")
        );

        // Reject negative or non-finite limits
        assert.throws(
          () =>
            attenuationEngine.bindRole({
              actorId: "actor:user:bob",
              scope: projScope,
              roleId: "role:viewer:no_limit",
              maxAutonomousLimit: -5000,
            }),
          (err: unknown) => err instanceof HierarchyValidationError
        );
      });

      it("should inherit parent validUntil when omitted in project binding", () => {
        const wsExpiry = new Date(Date.now() + 5000).toISOString();
        attenuationEngine.bindRole({
          actorId: "actor:user:charlie",
          scope: wsScope,
          roleId: "role:ops:standard",
          validUntil: wsExpiry,
        });

        // Project role binding omits validUntil
        const projBinding = attenuationEngine.bindRole({
          actorId: "actor:user:charlie",
          scope: projScope,
          roleId: "role:ops:standard",
        });

        // Must inherit parent validUntil and NOT be indefinite
        assert.equal(projBinding.validUntil, wsExpiry);
      });

      it("should deny project actions when actor's workspace role is revoked", () => {
        const wsBinding = attenuationEngine.bindRole({
          actorId: "actor:user:dan",
          scope: wsScope,
          roleId: "role:ops:standard",
        });

        attenuationEngine.bindRole({
          actorId: "actor:user:dan",
          scope: projScope,
          roleId: "role:ops:standard",
        });

        assert.equal(attenuationEngine.isActionPermitted("actor:user:dan", "ops:execute", projScope), true);

        // Revoke workspace binding
        attenuationEngine.revokeRole(wsBinding.bindingId);

        // Project actions must now be denied immediately
        assert.equal(attenuationEngine.isActionPermitted("actor:user:dan", "ops:execute", projScope), false);

        // Orphaned project bindings must be cascaded/cleared
        assert.equal(attenuationEngine.getActorBindingsInScope("actor:user:dan", projScope).length, 0);
      });
    });

    describe("7.3 Namespaced State Path Boundary Hardening", () => {
      it("should reject arbitrary unscoped paths under Company scope in isPathInScope", () => {
        const compScope: HierarchyScope = { level: "company", companyId: "comp-atlas" };

        // Valid company, workspace, and project paths must be accepted
        assert.equal(isPathInScope("companies/comp-atlas/vital-signs", compScope), true);
        assert.equal(isPathInScope("workspaces/ws-fleet/telemetry", compScope), true);
        assert.equal(isPathInScope("workspaces/ws-fleet/projects/proj-1/state", compScope), true);

        // Non-matching company path must be rejected
        assert.equal(isPathInScope("companies/comp-other/vital-signs", compScope), false);

        // Arbitrary un-namespaced paths must be strictly rejected
        assert.equal(isPathInScope("unscoped/passwords/root", compScope), false);
        assert.equal(isPathInScope("etc/shadow", compScope), false);
        assert.equal(isPathInScope("var/log/kernel", compScope), false);
        assert.equal(isPathInScope("random-key", compScope), false);
      });
    });
  });
});
