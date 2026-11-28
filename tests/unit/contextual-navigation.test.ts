import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Next.js App Router test context harness
// @ts-ignore
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
// @ts-ignore
import { PathnameContext, SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

import {
  getCompanySections,
  getWorkspaceSections,
  getProjectSections,
  filterNavSectionsByCapBAC,
  getRouteMetadata,
  SidebarSection,
} from "../../src/components/navigation";
import { HierarchyProvider, useHierarchy } from "../../src/context/HierarchyContext";
import { CapBACAuthProvider, PRESET_ACTORS, useCapBACAuth } from "../../src/context/CapBACAuthContext";
import ScopeSwitcher from "../../src/components/ScopeSwitcher";
import Sidebar from "../../src/components/Sidebar";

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

describe("Phase 2: Contextual Navigation & Breadcrumb Scope Switcher", () => {
  // ── 1. Multi-Tier Contextual Navigation Section Builders ──
  describe("1. Multi-Tier Contextual Section Builders", () => {
    it("generates genuine Company Scope sections with Executive Cockpit, Universal Primitives, and Ecosystem", () => {
      const sections = getCompanySections({ pendingCount: 3 });

      assert.equal(sections.length, 3, "Company scope should contain 3 sections");
      assert.equal(sections[0].title, "EXECUTIVE COCKPIT");
      assert.equal(sections[1].title, "UNIVERSAL PRIMITIVES");
      assert.equal(sections[2].title, "ECOSYSTEM");

      // Executive Cockpit items
      const cockpitHrefs = sections[0].items.map((i) => i.href);
      assert.ok(cockpitHrefs.includes("/overview"), "Should contain /overview");
      assert.ok(cockpitHrefs.includes("/operations"), "Should contain /operations");

      const operationsItem = sections[0].items.find((i) => i.href === "/operations");
      assert.equal(operationsItem?.badge, "3", "Operations badge should reflect pending approvals count");
      assert.ok(operationsItem?.requiredRoles?.includes("role:executive:board_member"));

      // Universal Primitives items
      const primitiveHrefs = sections[1].items.map((i) => i.href);
      assert.ok(primitiveHrefs.includes("/knowledge"), "Should contain /knowledge");
      assert.ok(primitiveHrefs.includes("/capabilities"), "Should contain /capabilities");
      assert.ok(primitiveHrefs.includes("/security"), "Should contain /security");

      // Ecosystem items (must include /workspaces)
      const ecosystemHrefs = sections[2].items.map((i) => i.href);
      assert.ok(ecosystemHrefs.includes("/workspaces"), "Ecosystem must include /workspaces link");
      assert.ok(ecosystemHrefs.includes("/network"), "Should contain /network");
      assert.ok(ecosystemHrefs.includes("/people-access"), "Should contain /people-access");
      assert.ok(ecosystemHrefs.includes("/settings"), "Should contain /settings");
    });

    it("generates genuine Workspace Scope sections with Overview, Projects, Resources, Apps, Team, and Settings", () => {
      const sections = getWorkspaceSections({
        workspaceId: "ws-fleet-ops",
        workspaceName: "Autonomous Fleet Operations",
        projectsCount: 4,
        appsCount: 3,
      });

      assert.equal(sections.length, 2, "Workspace scope should contain 2 sections");
      assert.equal(sections[0].title, "WORKSPACE");
      assert.equal(sections[1].title, "WORKSPACE GOVERNANCE");

      const wsItems = sections[0].items;
      assert.equal(wsItems[0].href, "/workspaces/ws-fleet-ops");
      assert.equal(wsItems[0].label, "Overview & Health");

      const projectsItem = wsItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=projects");
      assert.ok(projectsItem, "Should have Projects tab");
      assert.equal(projectsItem?.badge, "4", "Projects count badge should be 4");

      const resourcesItem = wsItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=resources");
      assert.ok(resourcesItem, "Should have Resources & Quotas tab");

      const appsItem = wsItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=apps");
      assert.ok(appsItem, "Should have Installed Apps tab");
      assert.equal(appsItem?.badge, "3", "Installed apps count badge should be 3");

      const govItems = sections[1].items;
      const teamItem = govItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=team");
      assert.ok(teamItem, "Should have Team & CapBAC Roles tab");
      assert.ok(teamItem?.requiredRoles?.includes("role:workspace:owner"));

      const settingsItem = govItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=settings");
      assert.ok(settingsItem, "Should have Workspace Settings tab");
    });

    it("generates genuine Project Scope Discord-style hybrid channels", () => {
      const sections = getProjectSections({
        projectSlug: "contract-settlement",
        projectName: "Q1 Freight Contract Settlement",
        workspaceId: "ws-fleet-ops",
        installedApps: ["trading-terminal", "dispatch-map", "crm-pipeline"],
        activeChannel: "mission-control",
      });

      assert.equal(sections.length, 3, "Project scope should contain 3 sections");
      assert.equal(sections[0].title, "STANDARD PRIMITIVES");
      assert.equal(sections[1].title, "INSTALLED APPS");
      assert.equal(sections[2].title, "PROJECT GOVERNANCE");

      // Standard Primitives (# channels)
      const primitiveItems = sections[0].items;
      assert.equal(primitiveItems.length, 4);
      assert.equal(primitiveItems[0].label, "mission-control");
      assert.equal(primitiveItems[0].badge, "Live");
      assert.equal(primitiveItems[0].channelType, "standard_primitive");

      assert.equal(primitiveItems[1].label, "resources-budget");
      assert.equal(primitiveItems[1].channelType, "standard_primitive");

      assert.equal(primitiveItems[2].label, "agent-operations");
      assert.equal(primitiveItems[2].channelType, "standard_primitive");

      assert.equal(primitiveItems[3].label, "commitments-slas");
      assert.equal(primitiveItems[3].channelType, "standard_primitive");

      // Installed BYOC Apps
      const appItems = sections[1].items;
      assert.equal(appItems.length, 3);
      assert.equal(appItems[0].label, "trading-terminal");
      assert.equal(appItems[0].channelType, "byoc_app");

      assert.equal(appItems[1].label, "dispatch-map");
      assert.equal(appItems[1].channelType, "byoc_app");

      assert.equal(appItems[2].label, "crm-pipeline");
      assert.equal(appItems[2].channelType, "byoc_app");

      // Project Governance
      const govItems = sections[2].items;
      assert.equal(govItems.length, 2);
      assert.equal(govItems[0].label, "channel-settings");
      assert.equal(govItems[1].label, "team-access");
    });
  });

  // ── 2. CapBAC Role-Based Nav Filtering & Empty Section Pruning ──
  describe("2. CapBAC Role-Based Nav Filtering", () => {
    it("allows root wildcard actor (*) to see all sections and items", () => {
      const sections = getCompanySections({ pendingCount: 2 });
      const filtered = filterNavSectionsByCapBAC(sections, { id: "actor:root", roles: ["*"] });

      assert.equal(filtered.length, 3, "All 3 sections should be retained");
      const allItemsCount = sections.reduce((sum, s) => sum + s.items.length, 0);
      const filteredItemsCount = filtered.reduce((sum, s) => sum + s.items.length, 0);
      assert.equal(filteredItemsCount, allItemsCount, "All items should be visible for wildcard actor");
    });

    it("hides Governance, Capabilities, Identity, and Settings from a restricted Viewer actor", () => {
      const sections = getCompanySections({ pendingCount: 2 });
      const viewerActor = { id: "actor:viewer", roles: ["role:logistics:viewer"] };
      const filtered = filterNavSectionsByCapBAC(sections, viewerActor);

      const allHrefs = filtered.flatMap((s) => s.items.map((i) => i.href));

      // Allowed public items
      assert.ok(allHrefs.includes("/overview"), "Overview should be visible");
      assert.ok(allHrefs.includes("/knowledge"), "Knowledge should be visible");
      assert.ok(allHrefs.includes("/security"), "Security should be visible");
      assert.ok(allHrefs.includes("/workspaces"), "Workspaces should be visible");
      assert.ok(allHrefs.includes("/network"), "Network should be visible");

      // Forbidden items for viewer
      assert.ok(!allHrefs.includes("/operations"), "Operations must be hidden from viewer");
      assert.ok(!allHrefs.includes("/capabilities"), "Capabilities BYOC must be hidden from viewer");
      assert.ok(!allHrefs.includes("/people-access"), "Identity & CapBAC must be hidden from viewer");
      assert.ok(!allHrefs.includes("/settings"), "Settings must be hidden from viewer");
    });

    it("allows developer actor to see /capabilities but hides /operations and /settings", () => {
      const sections = getCompanySections({ pendingCount: 2 });
      const devActor = { id: "actor:dev", roles: ["role:developer"] };
      const filtered = filterNavSectionsByCapBAC(sections, devActor);

      const allHrefs = filtered.flatMap((s) => s.items.map((i) => i.href));
      assert.ok(allHrefs.includes("/capabilities"), "Developer must see /capabilities");
      assert.ok(!allHrefs.includes("/operations"), "Developer should NOT see /operations");
      assert.ok(!allHrefs.includes("/settings"), "Developer should NOT see /settings");
    });

    it("prunes entire navigation section if all its items are unauthorized", () => {
      const testSections: SidebarSection[] = [
        {
          title: "PUBLIC SECTION",
          items: [
            { href: "/public-1", label: "Public 1", icon: null },
          ],
        },
        {
          title: "ADMIN ONLY SECTION",
          items: [
            { href: "/admin-1", label: "Admin 1", icon: null, requiredRoles: ["role:admin"] },
            { href: "/admin-2", label: "Admin 2", icon: null, requiredRoles: ["role:executive:board_member"] },
          ],
        },
      ];

      const viewerActor = { id: "actor:viewer", roles: ["role:viewer"] };
      const filtered = filterNavSectionsByCapBAC(testSections, viewerActor);

      assert.equal(filtered.length, 1, "Admin only section must be completely pruned");
      assert.equal(filtered[0].title, "PUBLIC SECTION");
      assert.equal(filtered[0].items.length, 1);
    });

    it("evaluates CapBACAuthorityToken actionPattern wildcards", () => {
      const sections = getCompanySections({ pendingCount: 5 });
      const actorWithoutRoles = { id: "actor:token_only", roles: [] };

      // Valid token granting operations:*
      const validToken = {
        actionPattern: "operations:*",
        validUntil: new Date(Date.now() + 3600000).toISOString(),
      };

      const filtered = filterNavSectionsByCapBAC(sections, actorWithoutRoles, validToken);
      const allHrefs = filtered.flatMap((s) => s.items.map((i) => i.href));

      assert.ok(allHrefs.includes("/operations"), "Actor with operations:* token should see /operations");
      assert.ok(!allHrefs.includes("/capabilities"), "Actor with operations:* token should NOT see /capabilities");
    });

    it("ignores expired CapBACAuthorityToken", () => {
      const sections = getCompanySections({ pendingCount: 5 });
      const actorWithoutRoles = { id: "actor:token_only", roles: [] };

      // Expired token
      const expiredToken = {
        actionPattern: "operations:*",
        validUntil: new Date(Date.now() - 3600000).toISOString(),
      };

      const filtered = filterNavSectionsByCapBAC(sections, actorWithoutRoles, expiredToken);
      const allHrefs = filtered.flatMap((s) => s.items.map((i) => i.href));

      assert.ok(!allHrefs.includes("/operations"), "Expired token must be rejected; /operations hidden");
    });

    it("rejects token with mismatched subjectActorId and prevents unauthorized access", () => {
      const sections = getCompanySections({ pendingCount: 5 });
      const unauthorizedActor = { id: "actor:guest", roles: [] };

      // Stolen token minted for Elena Vance
      const stolenToken = {
        subjectActorId: "actor:admin_elena",
        actionPattern: "operations:*",
        validUntil: new Date(Date.now() + 3600000).toISOString(),
      };

      const filtered = filterNavSectionsByCapBAC(sections, unauthorizedActor, stolenToken);
      const allHrefs = filtered.flatMap((s) => s.items.map((i) => i.href));

      assert.ok(!allHrefs.includes("/operations"), "Token with mismatched subjectActorId must be rejected; /operations hidden");

      // Authorized actor matching subjectActorId succeeds
      const authorizedActor = { id: "actor:admin_elena", roles: [] };
      const authorizedFiltered = filterNavSectionsByCapBAC(sections, authorizedActor, stolenToken);
      const authHrefs = authorizedFiltered.flatMap((s) => s.items.map((i) => i.href));
      assert.ok(authHrefs.includes("/operations"), "Token with matching subjectActorId must grant access to /operations");
    });

    it("rejects token with future validFrom timestamp", () => {
      const sections = getCompanySections({ pendingCount: 5 });
      const actor = { id: "actor:future_token", roles: [] };

      // Token not valid until tomorrow
      const futureToken = {
        subjectActorId: "actor:future_token",
        actionPattern: "operations:*",
        validFrom: new Date(Date.now() + 86400000).toISOString(),
        validUntil: new Date(Date.now() + 172800000).toISOString(),
      };

      const filtered = filterNavSectionsByCapBAC(sections, actor, futureToken);
      const allHrefs = filtered.flatMap((s) => s.items.map((i) => i.href));

      assert.ok(!allHrefs.includes("/operations"), "Token with future validFrom must be rejected; /operations hidden");
    });

    it("does not match partial role prefix role:ad:* to role:admin", () => {
      const testSections: SidebarSection[] = [
        {
          title: "ADMIN ONLY",
          items: [
            { href: "/admin-settings", label: "Admin Settings", icon: null, requiredRoles: ["role:admin"] },
          ],
        },
      ];

      // Actor with partial prefix role:ad:*
      const partialActor = { id: "actor:partial", roles: ["role:ad:*"] };
      const filtered = filterNavSectionsByCapBAC(testSections, partialActor);

      assert.equal(filtered.length, 0, "Partial prefix role:ad:* must NOT match role:admin; section pruned");

      // Actor with proper wildcard prefix role:admin:*
      const fullActor = { id: "actor:full", roles: ["role:admin:*"] };
      const filteredFull = filterNavSectionsByCapBAC(testSections, fullActor);
      assert.equal(filteredFull.length, 1, "Wildcard role:admin:* must match role:admin");
      assert.equal(filteredFull[0].items[0].href, "/admin-settings");
    });
  });

  // ── 3. Enterprise Breadcrumb Scope Switcher & Trail ──
  describe("3. Enterprise Breadcrumb Scope Switcher", () => {
    it("renders the ScopeSwitcher breadcrumb component cleanly via renderToStaticMarkup at Company Scope", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/overview" },
          React.createElement(
            HierarchyProvider,
            null,
            React.createElement(ScopeSwitcher, null)
          )
        )
      );

      assert.ok(html.includes("scope-switcher"), "Markup should contain .scope-switcher");
      assert.ok(html.includes("🏢"), "Markup should contain company emoji indicator");
      assert.ok(html.includes("Atlas Autonomous Enterprise") || html.includes("Atlas"), "Markup should display active company");
    });

    it("renders the ScopeSwitcher breadcrumb trail at Workspace Scope", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/workspaces/ws-fleet-ops" },
          React.createElement(
            HierarchyProvider,
            null,
            React.createElement(ScopeSwitcher, null)
          )
        )
      );

      assert.ok(html.includes("scope-switcher"), "Markup should contain .scope-switcher");
      assert.ok(html.includes("🏢"), "Markup should contain company segment");
      assert.ok(html.includes("⚡"), "Markup should contain workspace segment");
      assert.ok(html.includes("Fleet") || html.includes("Autonomous Fleet Operations"), "Markup should display workspace name");
    });

    it("renders the ScopeSwitcher breadcrumb trail at Project Scope", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/projects/contract-settlement", searchParams: "channel=mission-control" },
          React.createElement(
            HierarchyProvider,
            null,
            React.createElement(ScopeSwitcher, null)
          )
        )
      );

      assert.ok(html.includes("scope-switcher"), "Markup should contain .scope-switcher");
      assert.ok(html.includes("🏢"), "Markup should contain company segment");
      assert.ok(html.includes("⚡"), "Markup should contain workspace segment");
      assert.ok(html.includes("🎯"), "Markup should contain project segment");
      assert.ok(html.includes("Freight") || html.includes("Q1 Freight Contract Settlement"), "Markup should display project name");
    });

    it("renders route metadata accurately for workspaces and projects", () => {
      const wsMeta = getRouteMetadata("/workspaces");
      assert.equal(wsMeta.label, "Workspaces");

      const wsDetailMeta = getRouteMetadata("/workspaces/ws-fleet-ops");
      assert.equal(wsDetailMeta.label, "Workspaces");

      const projMeta = getRouteMetadata("/projects/contract-settlement");
      assert.equal(projMeta.label, "Projects & Channels");
    });
  });

  // ── 4. React Component Rendering & Discord Channels ──
  describe("4. React Component Rendering & Discord Channels", () => {
    it("renders the Sidebar with Company Scope navigation", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/overview" },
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

      assert.ok(html.includes("sidebar"), "Should contain sidebar container");
      assert.ok(html.includes("EXECUTIVE COCKPIT"), "Should render Executive Cockpit title");
      assert.ok(html.includes("UNIVERSAL PRIMITIVES"), "Should render Universal Primitives title");
      assert.ok(html.includes("ECOSYSTEM"), "Should render Ecosystem title");
      assert.ok(html.includes("/workspaces"), "Should render /workspaces nav link");
    });

    it("renders the Sidebar with Workspace Scope navigation", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/workspaces/ws-fleet-ops" },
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

      assert.ok(html.includes("sidebar"), "Should contain sidebar container");
      assert.ok(html.includes("WORKSPACE"), "Should render Workspace title");
      assert.ok(html.includes("Overview &amp; Health") || html.includes("Overview & Health"), "Should render Overview & Health");
      assert.ok(html.includes("WORKSPACE GOVERNANCE"), "Should render Workspace Governance title");
      assert.ok(html.includes("Team &amp; CapBAC") || html.includes("Team & CapBAC"), "Should render Team & CapBAC Roles");
    });

    it("renders the Sidebar with Project Scope Discord Channels", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/projects/contract-settlement", searchParams: "channel=mission-control" },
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

      assert.ok(html.includes("sidebar"), "Should contain sidebar container");
      assert.ok(html.includes("STANDARD PRIMITIVES"), "Should render Standard Primitives title");
      assert.ok(html.includes("mission-control"), "Should render #mission-control");
      assert.ok(html.includes("resources-budget"), "Should render #resources-budget");
      assert.ok(html.includes("INSTALLED APPS"), "Should render Installed Apps title");
      assert.ok(html.includes("PROJECT GOVERNANCE"), "Should render Project Governance title");
    });

    it("verifies preset CapBAC actors are available in CapBACAuthContext", () => {
      assert.ok(PRESET_ACTORS.length >= 4, "Should have multiple preset actors");
      const boardMember = PRESET_ACTORS.find((a) => a.id === "actor:human:elena_v");
      assert.ok(boardMember?.roles.includes("role:executive:board_member"));

      const financeActor = PRESET_ACTORS.find((a) => a.id === "actor:human:alex_r");
      assert.ok(financeActor?.roles.includes("role:finance:treasury_director"));

      const devActor = PRESET_ACTORS.find((a) => a.id === "actor:human:dev_marcus");
      assert.ok(devActor?.roles.includes("role:developer"));
    });

    it("synchronizes SSR initial state in HierarchyContext from pathname and searchParams", () => {
      function HierarchyDisplay() {
        const { scope, activeWorkspaceId, activeProjectSlug, activeChannel } = useHierarchy();
        return React.createElement(
          "div",
          { id: "ssr-hierarchy-debug" },
          `scope:${scope}|ws:${activeWorkspaceId}|proj:${activeProjectSlug}|ch:${activeChannel}`
        );
      }

      // Render workspace scope SSR (static markup without useEffect)
      const wsHtml = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/workspaces/ws-emea-ops" },
          React.createElement(
            HierarchyProvider,
            null,
            React.createElement(HierarchyDisplay, null)
          )
        )
      );
      assert.ok(wsHtml.includes("scope:workspace|ws:ws-emea-ops"), "SSR should parse workspace scope and wsId from route");

      // Render project scope SSR with query channel
      const projHtml = renderToStaticMarkup(
        React.createElement(
          MockAppRouter,
          { pathname: "/projects/route-eu", searchParams: "channel=resources-budget" },
          React.createElement(
            HierarchyProvider,
            null,
            React.createElement(HierarchyDisplay, null)
          )
        )
      );
      assert.ok(
        projHtml.includes("scope:project|ws:ws-emea-ops|proj:route-eu|ch:resources-budget"),
        "SSR should parse project scope, parent ws, slug, and channel from route"
      );
    });

    it("enforces subject, temporal window, and wildcard delimiter in CapBACAuthContext checkPermission", () => {
      // 1. Partial role prefix does NOT match
      let authPartial: any = null;
      renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: { id: "actor:partial", name: "Partial", roles: ["role:ad:*"], email: "p@e.io" } },
          React.createElement(() => {
            authPartial = useCapBACAuth();
            return null;
          })
        )
      );
      assert.equal(
        authPartial.checkPermission("admin:read", ["role:admin"]),
        false,
        "Partial prefix role:ad:* must NOT match role:admin in checkPermission"
      );

      // 2. Exact wildcard prefix matches
      let authFull: any = null;
      renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          { initialActor: { id: "actor:full", name: "Full", roles: ["role:admin:*"], email: "f@e.io" } },
          React.createElement(() => {
            authFull = useCapBACAuth();
            return null;
          })
        )
      );
      assert.equal(
        authFull.checkPermission("admin:read", ["role:admin"]),
        true,
        "Prefix role:admin:* must match role:admin in checkPermission"
      );

      // 3. Stolen token with mismatched subject is rejected
      let authStolen: any = null;
      const stolenToken = {
        subjectActorId: "actor:admin_elena",
        actionPattern: "operations:*",
        validUntil: new Date(Date.now() + 3600000).toISOString(),
      };
      renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          {
            initialActor: { id: "actor:guest", name: "Guest", roles: [] },
            initialToken: stolenToken,
          },
          React.createElement(() => {
            authStolen = useCapBACAuth();
            return null;
          })
        )
      );
      assert.equal(
        authStolen.checkPermission("operations:approve", ["role:executive:board_member"]),
        false,
        "Token with mismatched subjectActorId must be rejected by checkPermission"
      );

      // 4. Token with matching subject succeeds
      let authMatch: any = null;
      renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          {
            initialActor: { id: "actor:admin_elena", name: "Elena", roles: [] },
            initialToken: stolenToken,
          },
          React.createElement(() => {
            authMatch = useCapBACAuth();
            return null;
          })
        )
      );
      assert.equal(
        authMatch.checkPermission("operations:approve", ["role:executive:board_member"]),
        true,
        "Token with matching subjectActorId must be accepted by checkPermission"
      );

      // 5. Token with future validFrom is rejected
      let authFuture: any = null;
      const futureToken = {
        subjectActorId: "actor:future_actor",
        actionPattern: "operations:*",
        validFrom: new Date(Date.now() + 86400000).toISOString(),
        validUntil: new Date(Date.now() + 172800000).toISOString(),
      };
      renderToStaticMarkup(
        React.createElement(
          CapBACAuthProvider,
          {
            initialActor: { id: "actor:future_actor", name: "Future", roles: [] },
            initialToken: futureToken,
          },
          React.createElement(() => {
            authFuture = useCapBACAuth();
            return null;
          })
        )
      );
      assert.equal(
        authFuture.checkPermission("operations:approve", ["role:executive:board_member"]),
        false,
        "Token with future validFrom must be rejected by checkPermission"
      );
    });
  });
});
