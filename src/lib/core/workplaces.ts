import { appReleaseAvailable, appScopeActive } from "../apps/platform";
import { DatabaseSync } from "node:sqlite";
import { closeSync, fchmodSync, openSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { can, CoreError, resolveScope, type Principal } from "./authority";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { buildStatePath } from "../hierarchy/state-paths";
import { workspaceSections, type WorkPlace, type WorkDestination } from "./workplace-types";

const id = z.string().min(1).max(160);
export const placeSchema = z.strictObject({
  workspaceId: id, projectId: id.optional(), view: id, app: id.optional(), folder: id.optional(), file: id.optional(),
});

export class PersonalWorkplaces {
  private connection?: DatabaseSync;
  constructor(private readonly directory?: string) {}

  private db() {
    if (!this.connection) {
      const filename = this.directory ? join(this.directory, "personal-workplaces.sqlite") : ":memory:";
      if (this.directory) {
        const file = openSync(filename, "a", 0o600);
        try { fchmodSync(file, 0o600); } finally { closeSync(file); }
      }
      const connection = new DatabaseSync(filename);
      try {
        connection.exec("PRAGMA secure_delete = ON");
        connection.exec("CREATE TABLE IF NOT EXISTS places (actor TEXT NOT NULL, kind TEXT NOT NULL, place TEXT NOT NULL, PRIMARY KEY (actor, kind))");
      } catch (error) {
        connection.close();
        throw error;
      }
      this.connection = connection;
    }
    return this.connection;
  }

  read(actorId: string, kind: "recent" | "start"): WorkPlace | null {
    const row = this.db().prepare("SELECT place FROM places WHERE actor = ? AND kind = ?").get(actorId, kind);
    return row ? placeSchema.parse(JSON.parse(String(row.place))) : null;
  }

  set(actorId: string, kind: "recent" | "start", place: WorkPlace | null) {
    if (!place) {
      this.db().prepare("DELETE FROM places WHERE actor = ? AND kind = ?").run(actorId, kind);
      return;
    }
    this.db().prepare(`INSERT INTO places(actor,kind,place) VALUES (?,?,?)
      ON CONFLICT(actor,kind) DO UPDATE SET place=excluded.place WHERE places.place <> excluded.place`)
      .run(actorId, kind, JSON.stringify(place));
  }

  close() { this.connection?.close(); this.connection = undefined; }
}

// Resolve labels and access from current records every time a personal link is used.
export function workDestination(rt: ManagedCompanyRuntime, principal: Principal, place: WorkPlace | null, siteOrigin: string): WorkDestination | null {
  if (!place) return null;
  const { workspaceId, projectId, view } = place;
  const workspace = rt.hierarchy.getWorkspace(workspaceId);
  if (!workspace || !can(rt, principal, "core:view", { level: "workspace", companyId: rt.companyId, workspaceId })) return null;
  const project = projectId ? rt.hierarchy.getProject(projectId) : undefined;
  if (projectId && project?.workspaceId !== workspaceId) return null;
  const scope = resolveScope(rt, { workspaceId, projectId });
  if (!can(rt, principal, "core:view", scope)) return null;
  const settings = view === "settings" || view === "channel-settings";
  if (settings && !can(rt, principal, "core:manage", scope)) return null;
  const channel = project?.channels.find(item => item.enabled && item.slug === view);
  let section: string | undefined;
  if (project) section = channel?.name ?? (
    view === "apps" ? "Apps" :
    view === "approvals" ? "Approvals" :
    view === "activity" ? "Activity & Metrics" :
    view === "channel-settings" ? "Channel settings" : undefined
  );
  else if (Object.hasOwn(workspaceSections, view)) section = workspaceSections[view as keyof typeof workspaceSections];
  if (!section) return null;
  const params = new URLSearchParams({ companyId: rt.companyId, [project ? "channel" : "tab"]: view });
  if (place.app) {
    if (view !== "apps" && channel?.type !== "byoc_app") return null;
    try {
      const installation = rt.appPlatform.installation(scope, place.app);
      const release = rt.appPlatform.release(installation.releaseId);
      if (installation.status !== "active" || !appScopeActive(rt, scope) || !appReleaseAvailable(release, siteOrigin)) return null;
      params.set("app", place.app);
      section = release.manifest.name;
    } catch (error) {
      if (error instanceof CoreError && error.status === 404) return null;
      throw error;
    }
  }
  if (view === "files" && !can(rt, principal, "files:read", scope)) return null;
  if (place.folder || place.file) {
    if (view !== "files") return null;
    const actor = { actorId: principal.actorId, companyId: rt.companyId, enforceScopedRoles: true };
    try {
      const file = place.file ? rt.files.getFile(place.file, actor) : undefined;
      if (file) {
        if (file.deletedAt || buildStatePath(file.scope) !== buildStatePath(scope)) return null;
        place = { ...place, folder: file.parentFolderId ?? undefined };
      }
      if (place.folder) {
        const folder = rt.files.getFolder(place.folder, actor);
        if (folder.deletedAt || buildStatePath(folder.scope) !== buildStatePath(scope)) return null;
        params.set("folder", folder.id);
        section = folder.name;
      }
      if (file) {
        params.set("file", file.id);
        section = file.name;
      }
    } catch { return null; }
  }
  const path = project ? "/projects/" + encodeURIComponent(project.id) : "/workspaces/" + encodeURIComponent(workspaceId);
  return { place, title: project?.name ?? workspace.name, section, href: path + "?" + params };
}
