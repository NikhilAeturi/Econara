import { after, before, describe, it, beforeEach } from "node:test";
import { randomBytes } from "node:crypto";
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
  normalizeChannelSlug,
} from "../../src/components/navigation";
import { HierarchyProvider } from "../../src/context/HierarchyContext";
import { PRESET_ACTORS } from "../helpers/actors";
import { CapBACAuthProvider } from "../../src/context/CapBACAuthContext";
import Sidebar from "../../src/components/Sidebar";
import { NavigationLayoutProvider } from "../../src/context/NavigationLayoutContext";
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
    it("renders an accessible loading state until the project is loaded from the authenticated hierarchy", () => {
      for (const channel of [undefined, "resources-budget", "agent-ops", "commitments-slas", "team", "settings", "missing-channel"]) {
        const html = renderProjectPage(channel);
        assert.match(html, /role="status"[^>]*>Loading project/);
        assert.doesNotMatch(html, /Pacific Liner Corp|settlement_agent_alpha|BID LIQUIDITY/);
      }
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

    const operatorKey = randomBytes(32).toString("base64url");
    const previousKey = process.env.ECONARA_OPERATOR_KEY;
    const workspaceId = "ws-channel-tests";
    const projectId = "proj-contract-settlement";
    const projectSlug = "contract-settlement";
    let viewerKey: string;

    before(async () => {
      process.env.ECONARA_OPERATOR_KEY = operatorKey;
      const runtime = await runtimeService.ready();
      runtime.hierarchy.createWorkspace({ id: workspaceId, name: "Channel tests" });
      runtime.hierarchy.createProject({ id: projectId, workspaceId, name: "Contract settlement", slug: projectSlug });
      const actorId = "actor:human:channel-viewer";
      runtime.identity.registerActor({ actorId, name: "Project viewer", category: "human", trustLevel: "supervised" });
      runtime.hierarchy.bindRole({
        actorId, roleId: "role:core:viewer", assignedBy: "actor:root:admin",
        scope: { level: "workspace", companyId: runtime.companyId, workspaceId },
      });
      runtime.hierarchy.bindRole({
        actorId, roleId: "role:core:viewer", assignedBy: "actor:root:admin",
        scope: { level: "project", companyId: runtime.companyId, workspaceId, projectId },
      });
      viewerKey = (await runtime.actorCredentials.issue(actorId, "Channel tests", "actor:root:admin")).key;
    });

    after(() => {
      if (previousKey === undefined) delete process.env.ECONARA_OPERATOR_KEY;
      else process.env.ECONARA_OPERATOR_KEY = previousKey;
    });

    function call(id: string, body?: unknown, key: string | null = operatorKey) {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (key) headers.set("Authorization", `Bearer ${key}`);
      const request = new Request(`http://127.0.0.1/api/hierarchy/projects/${id}/channels`, {
        method: body === undefined ? "GET" : "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
        headers,
      });
      return (body === undefined ? GET : POST)(request, { params: Promise.resolve({ id }) });
    }

    it("returns matching project channels for both ID and slug", async () => {
      for (const id of [projectId, projectSlug]) {
        const response = await call(id, undefined, viewerKey);
        assert.equal(response.status, 200);
        const data = await response.json();
        assert.equal(data.projectId, projectId);
        assert.equal(data.projectSlug, projectSlug);
        assert.ok(data.channels.some(({ slug }: ProjectChannelConfig) => slug === "mission-control"));
      }
    });

    it("returns 404 for authenticated reads and writes on a missing project", async () => {
      assert.equal((await call("ghost-project")).status, 404);
      assert.equal((await call("ghost-project", { channels: validChannels })).status, 404);
    });

    it("replaces and toggles channels with durable persistence", async () => {
      assert.equal((await call(projectId, { channels: validChannels })).status, 200);
      const toggled = await call(projectId, { action: "toggle", channelSlug: "resources-budget", enabled: false });
      assert.equal(toggled.status, 200);
      const { channels } = await (await call(projectSlug)).json();
      assert.equal(channels[0].name, "Command Center");
      assert.equal(channels[1].enabled, false);
      assert.equal((await runtimeService.ready()).ledger.getLatestEntry().type, "project_channels_updated");
    });

    it("rejects unauthenticated readers and scoped viewers attempting to edit", async () => {
      assert.equal((await call(projectId, undefined, null)).status, 401);
      assert.equal((await call(projectId, { channels: validChannels }, viewerKey)).status, 403);
    });

    it("returns 400 for an invalid channel configuration", async () => {
      assert.equal((await call(projectId, { channels: [{ id: "", name: "" }] })).status, 400);
    });
  });

  // ─────────────────────────────────────────────────────────────
  // 4. CapBAC Role Enforcement & Dynamic Sidebar (R2 & R3)
  // ─────────────────────────────────────────────────────────────
  describe("4. CapBAC Role Enforcement & Dynamic Sidebar", () => {
    it("shows channel settings when the project management permission is granted", () => {
      const sections = getProjectSections({
        projectId: "contract-settlement",
        channels: DEFAULT_PROJECT_CHANNELS,
        canManage: true,
      });
      const governance = sections.find(({ title }) => title === "PROJECT GOVERNANCE");
      assert.ok(governance?.items.some(({ href }) => href.endsWith("?channel=channel-settings")));
    });

    it("keeps scoped team access visible and hides settings from a read-only project member", () => {
      const sections = getProjectSections({
        projectId: "contract-settlement",
        channels: DEFAULT_PROJECT_CHANNELS,
        canManage: false,
      });
      const governance = sections.find(({ title }) => title === "PROJECT GOVERNANCE");
      assert.deepEqual(governance?.items.map(({ href }) => href), ["/projects/contract-settlement?channel=team-access"]);
    });

    it("dynamically omits disabled channels in getProjectSections", () => {
      const customChannels: ProjectChannelConfig[] = [
        { id: "c1", name: "Mission Control", slug: "mission-control", enabled: true, order: 0, type: "standard_primitive" },
        { id: "c2", name: "Resources & Budget", slug: "resources-budget", enabled: false, order: 1, type: "standard_primitive" }, // Disabled
        { id: "c3", name: "Agent Operations", slug: "agent-operations", enabled: true, order: 2, type: "standard_primitive" },
        { id: "c4", name: "Commitments & SLAs", slug: "commitments-slas", enabled: true, order: 3, type: "standard_primitive" },
      ];

      const sections = getProjectSections({
        projectId: "contract-settlement",
        canManage: true,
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
        projectId: "contract-settlement",
        canManage: true,
        channels: customChannels,
      });

      const primSection = sections.find((s) => s.title === "STANDARD PRIMITIVES");
      assert.ok(primSection);
      assert.equal(primSection.items[0].label, "Agent Hub");
      assert.equal(primSection.items[1].label, "Mission Control");
    });

    it("waits for the project before rendering the authenticated channel list", () => {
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
              React.createElement(NavigationLayoutProvider, { children: React.createElement(Sidebar) })
            )
          )
        )
      );

      assert.match(html, /class="sidebar"/);
      assert.doesNotMatch(html, /BID LIQUIDITY|#trading-terminal/);
    });
  });
});
