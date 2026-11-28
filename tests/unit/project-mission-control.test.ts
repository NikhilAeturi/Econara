import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Next.js App Router test context harness
// @ts-ignore
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
// @ts-ignore
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import {
  getProjectSections,
  filterNavSectionsByCapBAC,
  normalizeChannelSlug,
} from "../../src/components/navigation";
import { HierarchyProvider } from "../../src/context/HierarchyContext";
import { CapBACAuthProvider, PRESET_ACTORS } from "../../src/context/CapBACAuthContext";
import Sidebar from "../../src/components/Sidebar";
import ProjectMissionControlPage from "../../src/app/projects/[slug]/page";
import { HierarchyEngine } from "../../src/lib/hierarchy/hierarchy-engine";
import { HierarchyValidationError, HierarchyNotFoundError } from "../../src/lib/hierarchy/errors";
import { DEFAULT_PROJECT_CHANNELS, ProjectChannelConfig } from "../../src/lib/hierarchy/types";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { runtimeService } from "../../src/lib/runtime-service";
import { GET, POST } from "../../src/app/api/hierarchy/projects/[id]/channels/route";

function createFulfilledPromise<T>(value: T): Promise<T> {
  const p: any = Promise.resolve(value);
  p.status = "fulfilled";
  p.value = value;
  return p;
}

function MockAppRouter({
  pathname = "/",
  searchParams = "",
  children,
}: {
  pathname?: string;
  searchParams?: string;
  children?: React.ReactNode;
}) {
  const mockRouter = {
    push: () => {},
    replace: () => {},
    prefetch: () => {},
    back: () => {},
    forward: () => {},
    refresh: () => {},
  };

  return React.createElement(
    AppRouterContext.Provider,
    { value: mockRouter },
    React.createElement(
      PathnameContext.Provider,
      { value: pathname },
      React.createElement(
        SearchParamsContext.Provider,
        { value: new URLSearchParams(searchParams) },
        children
      )
    )
  );
}

function renderProjectPage(channelParam?: string, actor?: any) {
  const search = channelParam ? `channel=${channelParam}` : "";
  return renderToStaticMarkup(
    React.createElement(
      MockAppRouter,
      { pathname: "/projects/contract-settlement", searchParams: search },
      React.createElement(
        CapBACAuthProvider,
        { initialActor: actor },
        React.createElement(
          HierarchyProvider,
          null,
          React.createElement(ProjectMissionControlPage, {
            params: createFulfilledPromise({ slug: "contract-settlement" }),
          })
        )
      )
    )
  );
}

describe("Phase 3: Project Mission Control & Discord-Style Channel Configuration", () => {
  // ─────────────────────────────────────────────────────────────
  // 1. Deep-Linking & Channel Switching Surface (Requirement R1)
  // ─────────────────────────────────────────────────────────────
  describe("1. Deep-Linking & Channel Switching Surface", () => {
    it("renders # mission-control by default when no channel param is provided", () => {
      const html = renderProjectPage();

      assert.ok(html.includes("Active Channel:"), "Header should render Active Channel indicator");
      assert.ok(html.includes("#mission-control"), "Should default to mission-control");
      assert.ok(html.includes("0 Conflicts"), "Should render OCC concurrency health");
      assert.ok(html.includes("Bernstein disjoint"), "Should display Bernstein OCC condition");
      assert.ok(html.includes("settlement_agent_alpha"), "Should display autonomous agent presence");
      assert.ok(html.includes("C_tot = C_avail + C_res"), "Should display invariant conservation equation");
    });

    it("deep-links to # resources-budget and renders scoped quotas and conservation checks", () => {
      const html = renderProjectPage("resources-budget");

      assert.ok(html.includes("#resources-budget"), "Should activate resources-budget channel");
      assert.ok(html.includes("Project Resource Quotas"), "Should render Quotas header");
      assert.ok(
        html.includes("Conservation Verified") || html.includes("Conserved"),
        "Should display Conservation Verified badge"
      );
      assert.ok(html.includes("Mathematical Conservation Invariant Proof"), "Should display conservation proof section");
      assert.ok(html.includes("ε = 0.000000000"), "Should verify mathematical epsilon bounds |ε| < 10^-9");
    });

    it("deep-links to # agent-operations (and shorthand # agent-ops), rendering 5W1H capability executions", () => {
      const htmlCanonical = renderProjectPage("agent-operations");
      assert.ok(htmlCanonical.includes("#agent-operations"), "Should activate agent-operations channel");
      assert.ok(htmlCanonical.includes("Active 5W1H Autonomous Capabilities"), "Should render capabilities header");
      assert.ok(htmlCanonical.includes("settle_freight_escrow"), "Should render settle_freight_escrow capability");
      assert.ok(htmlCanonical.includes("optimize_fuel_route"), "Should render optimize_fuel_route capability");
      assert.ok(htmlCanonical.includes("5W1H+Which Action Protocol Schema"), "Should render 5W1H protocol schema");

      // Verify shorthand alias # agent-ops resolves identically
      const htmlAlias = renderProjectPage("agent-ops");
      assert.ok(htmlAlias.includes("#agent-operations"), "Shorthand alias agent-ops should normalize to agent-operations");
      assert.ok(htmlAlias.includes("settle_freight_escrow"), "Should render capabilities under alias");
    });

    it("deep-links to # commitments-slas, rendering bilateral contracts and Merkle proofs", () => {
      const html = renderProjectPage("commitments-slas");

      assert.ok(html.includes("#commitments-slas"), "Should activate commitments-slas channel");
      assert.ok(html.includes("#CT-2026-Q1-004"), "Should render bilateral contract ID");
      assert.ok(html.includes("Pacific Liner Corp"), "Should display counterparty DID name");
      assert.ok(html.includes("RFC 8785 Canonical JSON Terms Hash"), "Should display RFC 8785 canonical hash");
      assert.ok(html.includes("Ed25519 Dual Signatures"), "Should display Ed25519 signatures");
      assert.ok(html.includes("Machine-Verifiable Telematics SLA Compliance"), "Should render machine-verifiable SLAs");
    });

    it("deep-links to # team-access (and shorthand # team), rendering attenuated CapBAC role bindings", () => {
      const htmlCanonical = renderProjectPage("team-access");
      assert.ok(htmlCanonical.includes("#team-access"), "Should activate team-access channel");
      assert.ok(htmlCanonical.includes("Project Team"), "Should render Project Team header");
      assert.ok(htmlCanonical.includes("Monotonic Attenuation Law"), "Should render Monotonic Attenuation Law banner");
      assert.ok(htmlCanonical.includes("Actions(P) ⊆ Actions(W)"), "Should display subset attenuation equation");
      assert.ok(htmlCanonical.includes("Live CapBAC Permission Evaluator"), "Should render live permission evaluator");

      // Verify shorthand alias # team
      const htmlAlias = renderProjectPage("team");
      assert.ok(htmlAlias.includes("#team-access"), "Shorthand alias team should normalize to team-access");
      assert.ok(htmlAlias.includes("Alex Rivera"), "Should render role bindings under shorthand alias");
    });

    it("deep-links to # channel-settings (and shorthand # settings), rendering Discord-style configuration editor", () => {
      const htmlCanonical = renderProjectPage("channel-settings");
      assert.ok(htmlCanonical.includes("#channel-settings"), "Should activate channel-settings channel");
      assert.ok(htmlCanonical.includes("Discord-Style Channel Configuration"), "Should render channel settings header");
      assert.ok(htmlCanonical.includes("Save Channel Layout") || htmlCanonical.includes("Access Restricted"), "Should render editor controls");

      // Verify shorthand alias # settings
      const htmlAlias = renderProjectPage("settings");
      assert.ok(htmlAlias.includes("#channel-settings"), "Shorthand alias settings should normalize to channel-settings");
      assert.ok(htmlAlias.includes("Discord-Style Channel Configuration"), "Should render editor under shorthand alias");
    });

    it("renders installed BYOC app channels (# trading-terminal, # dispatch-map, # crm-pipeline)", () => {
      const htmlTrading = renderProjectPage("trading-terminal");
      assert.ok(htmlTrading.includes("Trading Terminal BYOC App"), "Should render trading-terminal view");
      assert.ok(htmlTrading.includes("BID LIQUIDITY"), "Should render orderbook liquidity");

      const htmlDispatch = renderProjectPage("dispatch-map");
      assert.ok(htmlDispatch.includes("Telematics Dispatch Map BYOC App"), "Should render dispatch-map view");
      assert.ok(htmlDispatch.includes("GPS Telematics"), "Should render GPS telematics container");

      const htmlCrm = renderProjectPage("crm-pipeline");
      assert.ok(htmlCrm.includes("Customer Pipeline BYOC App"), "Should render crm-pipeline view");
    });

    it("falls back gracefully to unknown channel view with return link", () => {
      const html = renderProjectPage("non-existent-channel-xyz");
      assert.ok(html.includes("Channel #non-existent-channel-xyz Not Found"), "Should display channel not found message");
      assert.ok(html.includes("Return to # mission-control"), "Should offer return link to mission-control");
    });

    it("normalizes channel slugs accurately across canonical forms and shorthand aliases", () => {
      assert.equal(normalizeChannelSlug("mission-control"), "mission-control");
      assert.equal(normalizeChannelSlug("resources-budget"), "resources-budget");
      assert.equal(normalizeChannelSlug("agent-operations"), "agent-operations");
      assert.equal(normalizeChannelSlug("agent-ops"), "agent-operations");
      assert.equal(normalizeChannelSlug("commitments-slas"), "commitments-slas");
      assert.equal(normalizeChannelSlug("team-access"), "team-access");
      assert.equal(normalizeChannelSlug("team"), "team-access");
      assert.equal(normalizeChannelSlug("channel-settings"), "channel-settings");
      assert.equal(normalizeChannelSlug("settings"), "channel-settings");
      assert.equal(normalizeChannelSlug("trading-terminal"), "trading-terminal");
      assert.equal(normalizeChannelSlug(null), "mission-control");
      assert.equal(normalizeChannelSlug(undefined), "mission-control");
      assert.equal(normalizeChannelSlug(""), "mission-control");
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 2. Dynamic Channel Configuration & Hierarchy Engine (R2)
  // ─────────────────────────────────────────────────────────────
  describe("2. Dynamic Channel Configuration & Hierarchy Engine Updates", () => {
    let engine: HierarchyEngine;
    let ledger: CryptographicLedger;
    let workspaceId: string;
    let projectId: string;

    beforeEach(() => {
      ledger = new CryptographicLedger();
      engine = new HierarchyEngine("company-atlas", { ledger });
      const ws = engine.createWorkspace({ name: "Fleet Division", slug: "fleet-div" });
      workspaceId = ws.id;
      const proj = engine.createProject({
        workspaceId,
        name: "Route Delta Project",
        slug: "route-delta",
      });
      projectId = proj.id;
    });

    it("seeds project with all 7 standard primitives when created without explicit channels", () => {
      const channels = engine.getProjectChannels(projectId);
      assert.equal(channels.length, 7, "Should seed exactly 7 standard channels");
      assert.equal(channels[0].slug, "mission-control");
      assert.equal(channels[1].slug, "resources-budget");
      assert.equal(channels[2].slug, "agent-operations");
      assert.equal(channels[3].slug, "commitments-slas");
      assert.equal(channels[4].slug, "files");
      assert.equal(channels[5].slug, "team-access");
      assert.equal(channels[6].slug, "channel-settings");
    });

    it("retrieves project channels by slug as well as by project ID", () => {
      const byId = engine.getProjectChannels(projectId);
      const bySlug = engine.getProjectChannels("route-delta");
      assert.equal(byId.length, bySlug.length);
      assert.equal(byId[0].id, bySlug[0].id);
    });

    it("updates project channels via updateProjectChannels and normalizes order indices", () => {
      const original = engine.getProjectChannels(projectId);
      // Reorder channels: move commitments-slas to first position
      const reordered: ProjectChannelConfig[] = [
        { ...original[3], order: 0 },
        { ...original[0], order: 1 },
        { ...original[1], order: 2 },
        { ...original[2], order: 3 },
        { ...original[4], order: 4 },
        { ...original[5], order: 5 },
      ];

      const updated = engine.updateProjectChannels(projectId, reordered);
      assert.equal(updated.channels[0].slug, "commitments-slas");
      assert.equal(updated.channels[0].order, 0);
      assert.equal(updated.channels[1].slug, "mission-control");
      assert.equal(updated.channels[1].order, 1);
    });

    it("toggles channel enabled state via toggleChannel", () => {
      const projBefore = engine.getProject(projectId)!;
      assert.equal(projBefore.channels[1].enabled, true);

      // Disable resources-budget
      const projDisabled = engine.toggleChannel(projectId, "resources-budget", false);
      const chDisabled = projDisabled.channels.find((c) => c.slug === "resources-budget");
      assert.equal(chDisabled?.enabled, false);

      // Toggle back to true without explicit boolean
      const projEnabled = engine.toggleChannel(projectId, "resources-budget");
      const chEnabled = projEnabled.channels.find((c) => c.slug === "resources-budget");
      assert.equal(chEnabled?.enabled, true);
    });

    it("reorders channels via reorderChannels method", () => {
      const reordered = engine.reorderChannels(projectId, [
        "channel-settings",
        "team-access",
        "mission-control",
      ]);

      assert.equal(reordered.channels[0].slug, "channel-settings");
      assert.equal(reordered.channels[0].order, 0);
      assert.equal(reordered.channels[1].slug, "team-access");
      assert.equal(reordered.channels[1].order, 1);
      assert.equal(reordered.channels[2].slug, "mission-control");
      assert.equal(reordered.channels[2].order, 2);
    });

    it("configures a channel via configureChannel applying partial updates", () => {
      const configured = engine.configureChannel(projectId, "mission-control", {
        name: "Executive Command Center",
      });

      const mc = configured.channels.find((c) => c.slug === "mission-control");
      assert.equal(mc?.name, "Executive Command Center");
    });

    it("strictly rejects duplicate channel slugs with HierarchyValidationError", () => {
      const duplicateSlugChannels: ProjectChannelConfig[] = [
        { id: "ch-1", name: "Ch 1", slug: "duplicate-slug", enabled: true, order: 0, type: "standard_primitive" },
        { id: "ch-2", name: "Ch 2", slug: "duplicate-slug", enabled: true, order: 1, type: "standard_primitive" },
      ];

      assert.throws(
        () => engine.updateProjectChannels(projectId, duplicateSlugChannels),
        (err: unknown) =>
          err instanceof HierarchyValidationError && err.message.includes("Duplicate channel slug")
      );
    });

    it("strictly rejects duplicate channel IDs with HierarchyValidationError", () => {
      const duplicateIdChannels: ProjectChannelConfig[] = [
        { id: "ch-same-id", name: "Ch 1", slug: "slug-1", enabled: true, order: 0, type: "standard_primitive" },
        { id: "ch-same-id", name: "Ch 2", slug: "slug-2", enabled: true, order: 1, type: "standard_primitive" },
      ];

      assert.throws(
        () => engine.updateProjectChannels(projectId, duplicateIdChannels),
        (err: unknown) =>
          err instanceof HierarchyValidationError && err.message.includes("Duplicate channel id")
      );
    });

    it("appends an audit entry to the cryptographic ledger on channel updates", () => {
      const initialLedgerCount = ledger.length;
      engine.toggleChannel(projectId, "resources-budget", false);
      const afterLedgerCount = ledger.length;

      assert.ok(afterLedgerCount > initialLedgerCount, "Ledger should append audit block");
      const lastEntry = ledger.getLatestEntry();
      assert.equal(lastEntry?.type, "project_channels_updated");
    });

    it("emits a scoped project_channels_updated event to the scopedEventBus", (t, done) => {
      engine.subscribeScope(
        { level: "project", companyId: "company-atlas", workspaceId, projectId },
        (event) => {
          if (event.type === "project_channels_updated") {
            assert.equal(event.projectId, projectId);
            assert.ok(Array.isArray((event.payload as any)?.channels));
            done();
          }
        }
      );

      engine.toggleChannel(projectId, "agent-operations", false);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 3. API Route Persistence (Requirement R2)
  // ─────────────────────────────────────────────────────────────
  describe("3. API Route Persistence (POST & GET /api/hierarchy/projects/[id]/channels)", () => {
    const validChannels: ProjectChannelConfig[] = [
      { id: "c-mc", name: "Command Center", slug: "mission-control", enabled: true, order: 0, type: "standard_primitive" },
      { id: "c-res", name: "Budget Quota", slug: "resources-budget", enabled: true, order: 1, type: "standard_primitive" },
      { id: "c-ops", name: "Agent Hub", slug: "agent-operations", enabled: true, order: 2, type: "standard_primitive" },
    ];

    it("GET: successfully returns project channels for an existing project by ID (200 OK)", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/proj-contract-settlement/channels");
      const response = await GET(request, {
        params: Promise.resolve({ id: "proj-contract-settlement" }),
      });

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.success, true);
      assert.equal(data.projectId, "proj-contract-settlement");
      assert.ok(Array.isArray(data.channels));
      assert.ok(data.channels.length >= 4);
    });

    it("GET: successfully returns project channels for an existing project by slug (200 OK)", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/contract-settlement/channels");
      const response = await GET(request, {
        params: Promise.resolve({ id: "contract-settlement" }),
      });

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.success, true);
      assert.equal(data.projectSlug, "contract-settlement");
    });

    it("GET: returns 404 Not Found for a non-existent project", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/ghost-project-xyz/channels");
      const response = await GET(request, {
        params: Promise.resolve({ id: "ghost-project-xyz" }),
      });

      assert.equal(response.status, 404);
      const data = await response.json();
      assert.equal(data.success, false);
      assert.ok(data.error.includes("not found"));
    });

    it("POST: successfully updates and persists channels for an authorized admin actor (200 OK)", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/contract-settlement/channels", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:admin,role:workspace:owner",
          "x-actor-id": "actor:root:admin",
        },
        body: JSON.stringify({ channels: validChannels }),
      });

      const response = await POST(request, {
        params: Promise.resolve({ id: "contract-settlement" }),
      });

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.success, true);
      assert.equal(data.channels.length, 3);
      assert.equal(data.channels[0].name, "Command Center");
    });

    it("POST: supports granular action mode 'toggle' (200 OK)", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/contract-settlement/channels", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:project:lead",
        },
        body: JSON.stringify({ action: "toggle", channelSlug: "resources-budget", enabled: false }),
      });

      const response = await POST(request, {
        params: Promise.resolve({ id: "contract-settlement" }),
      });

      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.success, true);
    });

    it("POST: returns 403 Forbidden when caller has an unauthorized role (CapBAC guard)", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/contract-settlement/channels", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:logistics:viewer",
          "x-actor-id": "actor:human:viewer_sam",
        },
        body: JSON.stringify({ channels: validChannels }),
      });

      const response = await POST(request, {
        params: Promise.resolve({ id: "contract-settlement" }),
      });

      assert.equal(response.status, 403);
      const data = await response.json();
      assert.equal(data.success, false);
      assert.equal(
        data.error,
        "Unauthorized: Actor lacks required role or permissions for project channel configuration"
      );
    });

    it("POST: returns 400 Bad Request on invalid schema payload", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/contract-settlement/channels", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:admin",
        },
        body: JSON.stringify({
          channels: [{ id: "", name: "" }], // Missing required fields
        }),
      });

      const response = await POST(request, {
        params: Promise.resolve({ id: "contract-settlement" }),
      });

      assert.equal(response.status, 400);
      const data = await response.json();
      assert.equal(data.success, false);
    });

    it("POST: returns 404 Not Found when target project does not exist", async () => {
      const request = new Request("http://localhost:3000/api/hierarchy/projects/non-existent-proj/channels", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-actor-roles": "role:admin",
        },
        body: JSON.stringify({ channels: validChannels }),
      });

      const response = await POST(request, {
        params: Promise.resolve({ id: "non-existent-proj" }),
      });

      assert.equal(response.status, 404);
      const data = await response.json();
      assert.equal(data.success, false);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 4. CapBAC Role Enforcement & Dynamic Sidebar (R2 & R3)
  // ─────────────────────────────────────────────────────────────
  describe("4. CapBAC Role Enforcement & Dynamic Sidebar", () => {
    it("permits project leads, workspace owners, board members, and admins to access settings", () => {
      const adminActor = { id: "admin", roles: ["role:admin"] };
      const leadActor = { id: "lead", roles: ["role:project:lead"] };
      const boardActor = { id: "board", roles: ["role:executive:board_member"] };
      const rootActor = { id: "root", roles: ["*"] };

      const sections = getProjectSections({
        projectSlug: "contract-settlement",
        activeChannel: "mission-control",
      });

      for (const actor of [adminActor, leadActor, boardActor, rootActor]) {
        const filtered = filterNavSectionsByCapBAC(sections, actor);
        const govSection = filtered.find((s) => s.title === "PROJECT GOVERNANCE");
        assert.ok(govSection, `Actor with role ${actor.roles[0]} should see Project Governance`);
        const settingsItem = govSection?.items.find((i) => i.label === "channel-settings");
        assert.ok(settingsItem, "Should permit access to channel-settings");
      }
    });

    it("prunes # channel-settings from navigation for restricted viewer actors", () => {
      const viewerActor = { id: "viewer", roles: ["role:logistics:viewer"] };
      const devActor = { id: "dev", roles: ["role:developer"] };

      const sections = getProjectSections({
        projectSlug: "contract-settlement",
        activeChannel: "mission-control",
      });

      for (const actor of [viewerActor, devActor]) {
        const filtered = filterNavSectionsByCapBAC(sections, actor);
        const govSection = filtered.find((s) => s.title === "PROJECT GOVERNANCE");
        const settingsItem = govSection?.items.find((i) => i.label === "channel-settings");
        assert.equal(settingsItem, undefined, `Actor with role ${actor.roles[0]} must NOT see channel-settings`);
      }
    });

    it("dynamically omits disabled channels in getProjectSections", () => {
      const customChannels: ProjectChannelConfig[] = [
        { id: "c1", name: "Mission Control", slug: "mission-control", enabled: true, order: 0, type: "standard_primitive" },
        { id: "c2", name: "Resources & Budget", slug: "resources-budget", enabled: false, order: 1, type: "standard_primitive" }, // Disabled
        { id: "c3", name: "Agent Operations", slug: "agent-operations", enabled: true, order: 2, type: "standard_primitive" },
        { id: "c4", name: "Commitments & SLAs", slug: "commitments-slas", enabled: true, order: 3, type: "standard_primitive" },
      ];

      const sections = getProjectSections({
        projectSlug: "contract-settlement",
        activeChannel: "mission-control",
        channels: customChannels,
      });

      const primSection = sections.find((s) => s.title === "STANDARD PRIMITIVES");
      assert.ok(primSection);
      assert.equal(primSection.items.length, 3, "Should contain only 3 enabled primitives");
      const resItem = primSection.items.find((i) => i.label.toLowerCase().includes("resources"));
      assert.equal(resItem, undefined, "Disabled resources-budget should be omitted");
    });

    it("respects custom channel order in getProjectSections", () => {
      const customChannels: ProjectChannelConfig[] = [
        { id: "c1", name: "Agent Hub", slug: "agent-operations", enabled: true, order: 0, type: "standard_primitive" },
        { id: "c2", name: "Mission Control", slug: "mission-control", enabled: true, order: 1, type: "standard_primitive" },
      ];

      const sections = getProjectSections({
        projectSlug: "contract-settlement",
        activeChannel: "agent-operations",
        channels: customChannels,
      });

      const primSection = sections.find((s) => s.title === "STANDARD PRIMITIVES");
      assert.ok(primSection);
      assert.equal(primSection.items[0].label, "Agent Hub");
      assert.equal(primSection.items[1].label, "Mission Control");
    });

    it("renders the Sidebar with dynamic project channels and active channel highlighting", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/projects/contract-settlement", searchParams: "channel=agent-operations" },
          React.createElement(
            CapBACAuthProvider,
            null,
            React.createElement(
              HierarchyProvider,
              null,
              React.createElement(Sidebar, null)
            )
          )
        )
      );

      assert.ok(html.includes("sidebar"), "Should render sidebar");
      assert.ok(html.includes("STANDARD PRIMITIVES"), "Should render standard primitives section");
      assert.ok(html.includes("INSTALLED APPS"), "Should render installed apps section");
      assert.ok(html.includes("PROJECT GOVERNANCE"), "Should render project governance section");
      assert.ok(html.includes("active"), "Should highlight active channel link");
    });
  });
});
