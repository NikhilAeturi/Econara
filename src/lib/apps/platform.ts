import { randomUUID } from "node:crypto";
import { can, CoreError, requirePermission, type Principal } from "../core/authority";
import { hashCanonical } from "../crypto/hasher";
import type { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import { buildStatePath } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { appLaunchTargets, fileVersionPermission, partnerManifestSchema, type AppLaunchTarget, type LaunchMode, type PartnerManifest } from "./platform-manifest";

export interface PartnerRelease {
  id: string;
  digest: string;
  manifest: PartnerManifest;
  targets: AppLaunchTarget[];
  publishedAt: string;
}

export interface AppGrants {
  grantedPermissions: string[];
  allowAgents: boolean;
  shareEmbeddedMetadata: boolean;
}

export interface PartnerInstallation extends AppGrants {
  id: string;
  releaseId: string;
  releaseDigest: string;
  scope: HierarchyScope;
  status: "active" | "suspended" | "uninstalled";
  revision: number;
  createdAt: string;
  updatedAt: string;
}

interface FileVersionInput { fileId: string; version: number }
interface FileVersionResult extends FileVersionInput { contentSha256: string }
interface AppInvocation {
  operationId: string;
  result: FileVersionResult;
  evidence: { sequence: number; hash: string };
}

const event = {
  release: "CORE_APP_RELEASE_PUBLISHED",
  installation: "CORE_APP_INSTALLATION_CHANGED",
  launch: "CORE_APP_INTERFACE_LAUNCHED",
  invocation: "CORE_APP_ACTION_INVOKED",
} as const;

function exactScope(left: HierarchyScope, right: HierarchyScope) {
  return left.companyId === right.companyId && buildStatePath(left) === buildStatePath(right);
}

export function appScopeActive(runtime: ManagedCompanyRuntime, scope: HierarchyScope) {
  return (!scope.workspaceId || runtime.hierarchy.getWorkspace(scope.workspaceId)?.status === "active") &&
    (!scope.projectId || runtime.hierarchy.getProject(scope.projectId)?.status === "active");
}

function releaseDigest(manifest: PartnerManifest, targets: AppLaunchTarget[]) {
  return hashCanonical({ manifest, targets });
}

export function appReleaseTargets(release: PartnerRelease, siteOrigin: string) {
  const embedded = release.targets.find(({ mode }) => mode === "embedded");
  const targets = appLaunchTargets(release.manifest, siteOrigin, embedded?.origin);
  if (releaseDigest(release.manifest, targets) !== release.digest) {
    throw new CoreError("The installed app release does not match its approved destinations.", 409);
  }
  return targets;
}

export function appReleaseAvailable(release: PartnerRelease, siteOrigin: string) {
  try {
    appReleaseTargets(release, siteOrigin);
    return true;
  } catch (error) {
    if (error instanceof CoreError && error.status < 500) return false;
    throw error;
  }
}

export class ScopedAppPlatform {
  private readonly releases = new Map<string, PartnerRelease>();
  private readonly installations = new Map<string, PartnerInstallation>();
  private readonly requests = new Map<string, AppInvocation & { inputDigest: string }>();

  constructor(private readonly companyId: string, private readonly ledger: CryptographicLedger) {}

  public clear(): void {
    this.releases.clear();
    this.installations.clear();
    this.requests.clear();
  }

  public replay(entry: LedgerEntry): void {
    const { payload } = entry;
    if (entry.type === event.release) {
      const release = payload.release as PartnerRelease;
      const manifest = partnerManifestSchema.parse(release.manifest);
      if (payload.companyId !== this.companyId || release.digest !== releaseDigest(manifest, release.targets)) {
        throw new Error("A partner release failed ledger replay validation.");
      }
      this.releases.set(release.id, structuredClone(release));
    } else if (entry.type === event.installation) {
      const installation = payload.installation as PartnerInstallation;
      if (installation.scope.companyId !== this.companyId || this.releases.get(installation.releaseId)?.digest !== installation.releaseDigest) {
        throw new Error("A partner installation has an invalid release or company.");
      }
      this.installations.set(installation.id, structuredClone(installation));
    } else if (entry.type === event.invocation) {
      this.requests.set(String(payload.requestHash), { inputDigest: String(payload.inputDigest), operationId: String(payload.operationId),
        result: structuredClone(payload.result as FileVersionResult), evidence: { sequence: entry.sequence, hash: entry.hash },
      });
    }
  }

  public listReleases() {
    return [...this.releases.values()].map((release) => structuredClone(release));
  }

  public listInstallations(scope: HierarchyScope) {
    return [...this.installations.values()].filter((item) => exactScope(item.scope, scope)).map((item) => structuredClone(item));
  }

  public release(releaseId: string): PartnerRelease {
    const release = this.releases.get(releaseId);
    if (!release) throw new CoreError("Partner release not found.", 404);
    return structuredClone(release);
  }

  public installation(scope: HierarchyScope, installationId: string): PartnerInstallation {
    const installation = this.installations.get(installationId);
    if (!installation || !exactScope(installation.scope, scope)) throw new CoreError("App installation not found in this scope.", 404);
    return structuredClone(installation);
  }

  public async publish(actorId: string, manifest: PartnerManifest, siteOrigin: string, embeddedOrigin?: string) {
    const targets = appLaunchTargets(manifest, siteOrigin, embeddedOrigin);
    const id = `${manifest.publisherId}/${manifest.appId}@${manifest.version}`;
    const digest = releaseDigest(manifest, targets);
    const existing = this.releases.get(id);
    if (existing) {
      if (existing.digest !== digest) throw new CoreError("That version is already published. Use a new release version.", 409);
      return structuredClone(existing);
    }
    const release = { id, digest, manifest, targets, publishedAt: new Date().toISOString() };
    const entry = await this.ledger.appendDurable(event.release, { companyId: this.companyId, actorId, releaseId: id, release });
    this.replay(entry);
    return structuredClone(release);
  }

  private validateGrants(release: PartnerRelease, grants: AppGrants) {
    const declared = release.manifest.permissions;
    if (grants.grantedPermissions.some((permission) => !Object.hasOwn(declared, permission) || permission !== fileVersionPermission) ||
        (declared[fileVersionPermission]?.required && !grants.grantedPermissions.includes(fileVersionPermission))) {
      throw new CoreError("Choose declared permissions and approve all required permissions.", 400);
    }
    if (grants.shareEmbeddedMetadata && (!release.manifest.interfaces?.embedded || !grants.grantedPermissions.includes(fileVersionPermission))) {
      throw new CoreError("Sharing selected metadata requires an embedded interface and the file version permission.", 400);
    }
  }

  private async saveInstallation(actorId: string, change: string, installation: PartnerInstallation) {
    const entry = await this.ledger.appendDurable(event.installation, { ...installation.scope, actorId, actionName: change,
      installationId: installation.id, releaseId: installation.releaseId, status: installation.status, installation,
    });
    this.replay(entry);
    return structuredClone(installation);
  }

  public async install(actorId: string, scope: HierarchyScope, releaseId: string, grants: AppGrants, siteOrigin: string) {
    const release = this.release(releaseId);
    if (!release.manifest.targetScopes.includes(scope.level)) throw new CoreError("This release does not support this scope.", 409);
    appReleaseTargets(release, siteOrigin);
    this.validateGrants(release, grants);
    const { appId, publisherId } = release.manifest;
    const existing = this.listInstallations(scope).find((installation) => {
      const app = this.releases.get(installation.releaseId)?.manifest;
      return app?.appId === appId && app.publisherId === publisherId && installation.status !== "uninstalled";
    });
    if (existing) {
      if (existing.releaseId === release.id && existing.status === "active" && grants.allowAgents === existing.allowAgents &&
          grants.shareEmbeddedMetadata === existing.shareEmbeddedMetadata &&
          hashCanonical([...grants.grantedPermissions].sort()) === hashCanonical(existing.grantedPermissions)) return existing;
      throw new CoreError("An installation for this app already exists in this scope. Configure or remove it there.", 409);
    }
    const now = new Date().toISOString();
    return this.saveInstallation(actorId, "apps.install", { ...grants, grantedPermissions: [...grants.grantedPermissions].sort(),
      releaseId, releaseDigest: release.digest, id: `app-install-${randomUUID()}`, scope, revision: 1, status: "active", createdAt: now, updatedAt: now,
    });
  }

  public async update(actorId: string, scope: HierarchyScope, installationId: string,
    change: "configure" | "suspend" | "resume" | "uninstall", siteOrigin: string, expectedRevision?: number, grants?: AppGrants) {
    const current = this.installation(scope, installationId);
    const status = change === "suspend" ? "suspended" : change === "resume" ? "active" : change === "uninstall" ? "uninstalled" : current.status;
    if (change !== "configure" && status === current.status) return current;
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      throw new CoreError("The installation changed. Reload its current configuration.", 409);
    }
    if (current.status === "uninstalled") throw new CoreError("This installation was removed.", 409);
    const release = this.release(current.releaseId);
    if (change === "configure" || change === "resume") appReleaseTargets(release, siteOrigin);
    if (grants) this.validateGrants(release, grants);
    return this.saveInstallation(actorId, `apps.${change}`, { ...current, ...grants, status,
      grantedPermissions: [...(grants?.grantedPermissions ?? current.grantedPermissions)].sort(),
      revision: current.revision + 1, updatedAt: new Date().toISOString(),
    });
  }

  private authorizeUse(runtime: ManagedCompanyRuntime, actor: Principal, scope: HierarchyScope, installationId: string, siteOrigin: string) {
    requirePermission(runtime, actor, "core:view", scope);
    const installation = this.installation(scope, installationId);
    if (installation.status !== "active" || !appScopeActive(runtime, scope)) throw new CoreError("This app is unavailable in the selected scope.", 409);
    if (actor.category !== "human" && !(actor.category === "agent" && installation.allowAgents)) {
      throw new CoreError("This installation does not allow agent access.", 403);
    }
    const release = this.release(installation.releaseId);
    const targets = appReleaseTargets(release, siteOrigin);
    return { installation, release, targets };
  }

  public async launch(runtime: ManagedCompanyRuntime, actor: Principal, scope: HierarchyScope, installationId: string, mode: LaunchMode, siteOrigin: string) {
    if (actor.category !== "human") throw new CoreError("Launching an app interface requires a person.", 403);
    const { release, targets } = this.authorizeUse(runtime, actor, scope, installationId, siteOrigin);
    const options = targets.filter((target) => target.mode === mode);
    const selected = options.find(({ kind }) => kind === "app_link") ?? options[0];
    if (!selected) throw new CoreError("This release does not declare that launch destination.", 404);
    await this.ledger.appendDurable(event.launch, { ...scope, actorId: actor.actorId, installationId, releaseId: release.id, mode, origin: selected.origin });
    const fallbackUrl = options.length > 1 ? options.find(({ kind }) => kind === "setup")?.url : undefined;
    return { ...selected, fallbackUrl };
  }

  public async invoke(runtime: ManagedCompanyRuntime, actor: Principal, scope: HierarchyScope, installationId: string,
    actionId: string, input: FileVersionInput, key: string, siteOrigin: string, channel: "host" | "embedded") {
    const { installation, release } = this.authorizeUse(runtime, actor, scope, installationId, siteOrigin);
    if (!Object.hasOwn(release.manifest.actions, actionId)) throw new CoreError("App action not found.", 404);
    const action = release.manifest.actions[actionId];
    if (!action.uses.every((permission) => installation.grantedPermissions.includes(permission))) {
      throw new CoreError("The installation has not granted this action’s permissions.", 403);
    }
    if (channel === "embedded" && (actor.category !== "human" || !installation.shareEmbeddedMetadata)) {
      throw new CoreError("This installation has not granted disclosure to the publisher view.", 403);
    }
    requirePermission(runtime, actor, "files:read", scope);
    const fileActor = { actorId: actor.actorId, companyId: scope.companyId, enforceScopedRoles: true };
    let file;
    try {
      file = runtime.files.getFile(input.fileId, fileActor);
    } catch (error) {
      if (error instanceof Error && "httpStatus" in error && [403, 404].includes(Number(error.httpStatus))) {
        throw new CoreError("File version not found in this scope.", 404);
      }
      throw error;
    }
    if (!exactScope(file.scope, scope) || file.deletedAt) throw new CoreError("File version not found in this scope.", 404);
    const version = runtime.files.getVersionHistory(file.id, fileActor).find((item) => item.version === input.version);
    if (!version || !/^[a-f0-9]{64}$/.test(version.contentSha256)) throw new CoreError("Recorded file version not found.", 404);
    const result = { fileId: file.id, version: version.version, contentSha256: version.contentSha256 };
    const requestHash = hashCanonical([actor.actorId, key]);
    const inputDigest = hashCanonical({ installationId, releaseDigest: release.digest, actionId, input, channel });
    const prior = this.requests.get(requestHash);
    if (prior) {
      if (prior.inputDigest !== inputDigest || prior.result.contentSha256 !== result.contentSha256) {
        throw new CoreError("This request key was already used for different work.", 409);
      }
      const { inputDigest: _digest, ...response } = prior;
      return structuredClone(response);
    }
    const operationId = `app-operation-${randomUUID()}`;
    const entry = await this.ledger.appendDurable(event.invocation, { ...scope, actorId: actor.actorId, actionName: action.binding.operation,
      actionId, operationId, requestHash, inputDigest, installationId, releaseId: release.id, releaseDigest: release.digest,
      fileId: result.fileId, version: result.version, result, channel, status: "verified",
    });
    this.replay(entry);
    return { operationId, result, evidence: { sequence: entry.sequence, hash: entry.hash } };
  }
}

export function availableAppActions(runtime: ManagedCompanyRuntime, actor: Principal, scope: HierarchyScope,
  release: PartnerRelease, installation: PartnerInstallation) {
  if (!can(runtime, actor, "files:read", scope)) return [];
  return Object.entries(release.manifest.actions).filter(([, action]) =>
    action.uses.every((permission) => installation.grantedPermissions.includes(permission))).map(([id, action]) => ({ id, ...action }));
}
