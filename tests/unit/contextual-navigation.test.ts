import { existsSync, readdirSync } from "node:fs";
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
  companyPages,
  SidebarSection,
} from "../../src/components/navigation";
import { HierarchyProvider, useHierarchy } from "../../src/context/HierarchyContext";
import { PRESET_ACTORS } from "../helpers/actors";
import { CapBACAuthProvider, useCapBACAuth } from "../../src/context/CapBACAuthContext";
import ScopeSwitcher from "../../src/components/ScopeSwitcher";
import Sidebar from "../../src/components/Sidebar";
import { NavigationLayoutProvider } from "../../src/context/NavigationLayoutContext";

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
    it("includes the configured company destinations and pending approval count", () => {
      const sections = getCompanySections({ pendingCount: 3 });
      const items = sections.flatMap(({ items }) => items);
      for (const destination of ["/overview", "/operations", "/knowledge", "/security", "/workspaces", "/network"]) {
        assert.ok(items.some(({ href }) => href === destination), destination);
      }
      assert.equal(items.find(({ href }) => href === "/operations")?.badge, "3");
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
      assert.equal(sections[1].title, "WORKSPACE SETTINGS");

      const wsItems = sections[0].items;
      assert.equal(wsItems[0].href, "/workspaces/ws-fleet-ops");
      assert.equal(wsItems[0].label, "Overview");

      const projectsItem = wsItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=projects");
      assert.ok(projectsItem, "Should have Projects tab");
      assert.equal(projectsItem?.badge, "4", "Projects count badge should be 4");

      const resourcesItem = wsItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=resources");
      assert.ok(resourcesItem, "Should have Resources tab");

      const appsItem = wsItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=apps");
      assert.ok(appsItem, "Should have Installed Apps tab");
      assert.equal(appsItem?.badge, "3", "Installed apps count badge should be 3");

      const govItems = sections[1].items;
      const teamItem = govItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=team");
      assert.ok(teamItem, "Should have People & access tab");
      assert.ok(teamItem?.requiredRoles?.includes("role:workspace:owner"));

      const settingsItem = govItems.find((i) => i.href === "/workspaces/ws-fleet-ops?tab=settings");
      assert.ok(settingsItem, "Should have Settings tab");
    });

    it("lists only configured and enabled project channels in saved order", () => {
      const sections = getProjectSections({
        projectId: "refit-lift",
        canManage: true,
        channels: [
          { id: "activity", slug: "mission-control", name: "Site activity", type: "standard_primitive", enabled: true, order: 2 },
          { id: "capacity", slug: "resources-budget", name: "Lift capacity", type: "standard_primitive", enabled: true, order: 1 },
          { id: "documents", slug: "files", name: "Inspection files", type: "standard_primitive", enabled: false, order: 0 },
          { id: "installed", slug: "calendar", name: "Installed calendar", type: "byoc_app", enabled: true, order: 3 },
          { id: "settings", slug: "channel-settings", name: "Project channels", type: "standard_primitive", enabled: true, order: 4 },
        ],
      });

      assert.deepEqual(sections.map(({ title }) => title), ["PROJECT TOOLS", "INSTALLED APPS", "PROJECT SETTINGS"]);
      assert.deepEqual(sections[0].items.map(({ label, href, badge }) => ({ label, href, badge })), [
        { label: "Lift capacity", href: "/projects/refit-lift?channel=resources-budget", badge: undefined },
        { label: "Site activity", href: "/projects/refit-lift?channel=mission-control", badge: undefined },
      ]);
      assert.deepEqual(sections[1].items.map(({ label, channelType }) => ({ label, channelType })), [
        { label: "Installed calendar", channelType: "byoc_app" },
      ]);
      assert.deepEqual(sections[2].items.map(({ label }) => label), ["Project channels"]);
      assert.deepEqual(getProjectSections({ projectId: "refit-lift", channels: [], canManage: true }), []);
    });
  });

  // ── 2. CapBAC Role-Based Nav Filtering & Empty Section Pruning ──
  describe("2. CapBAC Role-Based Nav Filtering", () => {
    it("allows root wildcard actor (*) to see all sections and items", () => {
      const sections = getCompanySections({ pendingCount: 2 });
      const filtered = filterNavSectionsByCapBAC(sections, { id: "actor:root", roles: ["*"] });

      assert.equal(filtered.length, sections.length);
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
    it("renders the scope selector after authenticated hierarchy data loads", () => {
      for (const pathname of ["/overview", "/workspaces/ws-fleet-ops", "/projects/contract-settlement"]) {
        const html = renderToStaticMarkup(React.createElement(MockAppRouter, { pathname },
          React.createElement(HierarchyProvider, null, React.createElement(ScopeSwitcher))));
        assert.equal(html, "");
      }
    });

    it("lists each company page once and keeps administration links permission-aware", () => {
      const granted = { viewCompany: true, administer: true, manageCompany: true, manageProjects: [], manageWorkspaces: [] };
      const routes = companyPages(granted, true).flatMap(section => section.items.map(item => item.href));
      // Team redirects to People & access. Sign-in is outside the console. API access is a redirect helper to People & access. My work stays accessible via Overview/direct route without separate primary sidebar clutter.
      const omitted = new Set(["team", "sign-in", "api-keys", "my-work"]);
      const expected = readdirSync("src/app").filter(name => !omitted.has(name) && existsSync("src/app/" + name + "/page.tsx"));
      assert.deepEqual([...routes].sort(), expected.map(name => "/" + name).sort());
      const member = companyPages({ ...granted, viewCompany: false, administer: false, manageCompany: false }, false)
        .flatMap(section => section.items.map(item => item.href));
      assert.ok(member.includes("/overview"));
      assert.ok(member.includes("/inbox"));
      for (const path of ["/knowledge", "/integrations", "/network", "/retention", "/people-access"]) assert.ok(!member.includes(path));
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
              React.createElement(NavigationLayoutProvider, { children: React.createElement(Sidebar) })
            )
          )
        )
      );

      assert.ok(html.includes("sidebar"), "Should contain sidebar container");
      assert.match(html, /href="\/overview"/);
      assert.match(html, /href="\/inbox"/);
      assert.match(html, /href="\/applications"/);
      assert.match(html, /href="\/operations"/);
      assert.match(html, /href="\/workspaces"/);
      assert.match(html, /href="\/projects"/);
      assert.match(html, /href="\/settings"/);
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
              React.createElement(NavigationLayoutProvider, { children: React.createElement(Sidebar) })
            )
          )
        )
      );

      assert.ok(html.includes("sidebar"), "Should contain sidebar container");
      assert.ok(html.includes("WORKSPACE"), "Should render Workspace title");
      assert.ok(html.includes("Overview &amp; Health") || html.includes("Overview"), "Should render Overview");
      assert.ok(html.includes("WORKSPACE SETTINGS"), "Should render Workspace Governance title");
      assert.ok(html.includes("People &amp; access"), "Should render People & access");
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
              React.createElement(NavigationLayoutProvider, { children: React.createElement(Sidebar) })
            )
          )
        )
      );

      assert.ok(html.includes("sidebar"), "Should contain sidebar container");
      assert.doesNotMatch(html, /href="[^"]*channel=(trading-terminal|dispatch-map|crm-pipeline)"/);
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
        projHtml.includes("scope:project|ws:null|proj:null|ch:resources-budget"),
        "SSR should parse the channel and wait for the authenticated project"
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
