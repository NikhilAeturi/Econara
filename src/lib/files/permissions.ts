import type { AuditComplianceSubstrate } from "../compliance/compliance-engine";
import type { CryptographicLedger } from "../crypto/ledger";
import { CapBACAttenuationEngine } from "../hierarchy/capbac-attenuation";
import type { HierarchyEngine } from "../hierarchy/hierarchy-engine";
import { HierarchyValidationError } from "../hierarchy/errors";
import { assertNoPathTraversal, buildStatePath, isPathInScope } from "../hierarchy/state-paths";
import type { IdentityAuthorityEngine } from "../identity/identity-authority-engine";
import { RoleGraph } from "../identity/role-graph";
import type { ActorIdentity, CapBACAuthorityToken } from "../identity/types";
import type { Actor } from "../kernel/types";
import {
  FileAccessDeniedError,
  FilePathTraversalError,
  FileTenantIsolationError,
  FileValidationError,
} from "./errors";
import {
  COMPANY_ID_PATTERN,
  FileNode,
  FilePermission,
  FileShareGrant,
  HierarchyScope,
  HierarchyScopeSchema,
} from "./types";

export type FileAction =
  | "files:create"
  | "files:read"
  | "files:update"
  | "files:rename"
  | "files:move"
  | "files:copy"
  | "files:delete"
  | "files:restore"
  | "files:share"
  | "files:revoke_share"
  | "files:link_graph"
  | "deployments:promote";

export interface FileAccessActorContext {
  actorId: string;
  companyId?: string;
  enforceScopedRoles?: boolean;
  capbacToken?: CapBACAuthorityToken | string;
  tokenChain?: Array<CapBACAuthorityToken | string>;
  purpose?: string;
}

export interface FileAccessDecision {
  allowed: boolean;
  actor: ActorIdentity;
  kernelActor: Actor;
  grantedVia: "role" | "capbac" | "share_grant" | "owner";
  matchedGrantId?: string;
  reason?: string;
}

export interface FileAccessGuardOptions {
  companyId: string;
  identity: IdentityAuthorityEngine;
  hierarchy?: HierarchyEngine;
  compliance?: AuditComplianceSubstrate;
  ledger?: CryptographicLedger;
  getSharesForFile?: (fileId: string) => FileShareGrant[];
}

export interface AuthorizeFileParams {
  actorCtx?: FileAccessActorContext;
  action: FileAction;
  scope: HierarchyScope;
  file?: FileNode;
  targetScope?: HierarchyScope;
  resourceId?: string;
  shares?: FileShareGrant[];
  purpose?: string;
}

const FULL_ADMIN_DEV_ROLES = new Set([
  "*",
  "admin",
  "role:admin",
  "role:executive:board_member",
  "role:developer",
  "role:compute:devops_architect",
]);

const COLLABORATOR_ROLES = new Set([
  "role:finance:treasury_director",
  "role:finance:settlement_agent",
  "role:logistics:dispatcher",
  "role:transport:dispatch_director",
  "role:enterprise:operator",
  "role:sales",
  "role:trader",
  "role:maritime:line_operator",
  "role:compute:cluster_scheduler",
  "role:system:telematics_daemon",
]);

const EXPLICIT_VIEWER_ROLES = new Set([
  "role:logistics:viewer",
  "role:audit:internal_auditor",
  "role:transport:compliance_officer",
]);

function isViewerRoleId(roleId: string): boolean {
  return (
    EXPLICIT_VIEWER_ROLES.has(roleId) ||
    roleId.endsWith(":viewer") ||
    roleId.endsWith(":read_only")
  );
}

function mapActionToSharePermission(action: FileAction): FilePermission | null {
  switch (action) {
    case "files:read":
    case "files:copy":
      return "read";
    case "files:update":
    case "files:rename":
    case "files:move":
      return "write";
    case "files:share":
    case "files:revoke_share":
      return "share";
    case "files:delete":
    case "files:restore":
      return "delete";
    case "files:create":
    case "files:link_graph":
    case "deployments:promote":
    default:
      return null;
  }
}

function isShareGrantActive(grant: FileShareGrant, nowMs: number): boolean {
  if (grant.revokedAt !== null) return false;
  if (grant.expiresAt) {
    const expMs = Date.parse(grant.expiresAt);
    if (!Number.isFinite(expMs) || expMs <= nowMs) {
      return false;
    }
  }
  return true;
}

/**
 * Idempotently defines standard file capability roles on an IdentityAuthorityEngine's
 * RoleGraph without mutating any pre-existing roles or hardcoding tenant IDs.
 */
export function ensureStandardFileRoles(identity: IdentityAuthorityEngine): void {
  if (!identity.roleGraph.getRole("role:admin")) {
    identity.roleGraph.defineRole({
      tenantId: identity.tenantId,
      roleId: "role:admin",
      displayName: "Enterprise Administrator",
      description: "Full administrative authority across enterprise resources and files",
      inheritsFrom: [],
      permittedActions: ["*"],
    });
  }

  if (!identity.roleGraph.getRole("role:developer")) {
    identity.roleGraph.defineRole({
      tenantId: identity.tenantId,
      roleId: "role:developer",
      displayName: "Platform Developer",
      description: "Authority to create/edit source code, link knowledge graph, and promote deployments",
      inheritsFrom: [],
      permittedActions: ["files:*", "deployments:promote"],
    });
  }

  if (!identity.roleGraph.getRole("role:logistics:viewer")) {
    identity.roleGraph.defineRole({
      tenantId: identity.tenantId,
      roleId: "role:logistics:viewer",
      displayName: "Logistics Read-Only Viewer",
      description: "Scope-isolated read-only viewer for owned, bound, or shared files",
      inheritsFrom: [],
      permittedActions: ["files:read"],
      deniedActions: [
        "files:create",
        "files:update",
        "files:rename",
        "files:move",
        "files:copy",
        "files:delete",
        "files:restore",
        "files:share",
        "files:revoke_share",
        "files:link_graph",
        "deployments:promote",
      ],
    });
  }
}

function matchesFootprintPrefix(key: string, prefix: string): boolean {
  if (!prefix || typeof prefix !== "string") return false;
  if (prefix === "*") return true;
  if (key === prefix) return true;
  const normalizedPrefix = prefix.endsWith("/") ? prefix : `${prefix}/`;
  return key.startsWith(normalizedPrefix);
}

function parseCapBACHeaderOrObject(
  raw: CapBACAuthorityToken | string
): CapBACAuthorityToken | null {
  if (typeof raw === "object" && raw !== null) {
    if ("token" in raw && (raw as any).token && typeof (raw as any).token === "object") {
      return (raw as any).token as CapBACAuthorityToken;
    }
    return raw;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tryParseJson = (jsonStr: string): CapBACAuthorityToken | null => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if ("token" in parsed && parsed.token && typeof parsed.token === "object") {
          return parsed.token as CapBACAuthorityToken;
        }
        return parsed as CapBACAuthorityToken;
      }
      return null;
    } catch {
      return null;
    }
  };

  if (trimmed.startsWith("{")) {
    return tryParseJson(trimmed);
  }

  try {
    const decoded = Buffer.from(trimmed, "base64url").toString("utf8");
    return tryParseJson(decoded);
  } catch {
    return null;
  }
}

function parseCapBACPayloadWithChain(
  raw: CapBACAuthorityToken | string,
  extraChain?: Array<CapBACAuthorityToken | string>
): { token: CapBACAuthorityToken | null; chain: CapBACAuthorityToken[] } {
  const chain: CapBACAuthorityToken[] = [];
  const pushItem = (item: unknown) => {
    if (!item) return;
    if (typeof item === "string" || (typeof item === "object" && !Array.isArray(item))) {
      const parsed = parseCapBACHeaderOrObject(item as CapBACAuthorityToken | string);
      if (parsed && parsed.tokenId) {
        chain.push(parsed);
      }
    }
  };

  let rawObj: Record<string, unknown> | null = null;
  if (typeof raw === "object" && raw !== null) {
    rawObj = raw as unknown as Record<string, unknown>;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed) {
      try {
        const jsonStr = trimmed.startsWith("{")
          ? trimmed
          : Buffer.from(trimmed, "base64url").toString("utf8");
        const parsed = JSON.parse(jsonStr);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          rawObj = parsed as Record<string, unknown>;
        }
      } catch {
        rawObj = null;
      }
    }
  }

  const token = parseCapBACHeaderOrObject(raw);
  if (rawObj) {
    if (Array.isArray(rawObj.tokenChain)) {
      for (const item of rawObj.tokenChain) pushItem(item);
    }
    if (rawObj.parentToken) {
      pushItem(rawObj.parentToken);
    }
  }
  if (Array.isArray(extraChain)) {
    for (const item of extraChain) pushItem(item);
  }

  return { token, chain };
}

function toKernelActor(identity: ActorIdentity, companyId: string): Actor {
  const actorType =
    identity.category === "external_company" ? "external_company" : identity.category;
  return {
    id: identity.actorId,
    type: actorType,
    name: identity.name,
    companyId,
    roles: [...identity.assignedRoles],
    metadata: {
      trustLevel: identity.trustLevel,
      ...(identity.metadata ?? {}),
    },
  };
}

/**
 * Fail-closed CapBAC, RoleGraph, HierarchyScope, and ShareGrant security guard
 * for Econara's Unified File Control Plane.
 */
export class FileAccessGuard {
  public readonly companyId: string;
  private readonly identity: IdentityAuthorityEngine;
  private readonly hierarchy?: HierarchyEngine;
  private readonly compliance?: AuditComplianceSubstrate;
  private readonly ledger?: CryptographicLedger;
  private readonly getSharesForFile?: (fileId: string) => FileShareGrant[];
  private readonly registeredDelegableTokens = new Map<string, CapBACAuthorityToken>();

  constructor(options: FileAccessGuardOptions) {
    if (!options?.companyId || !COMPANY_ID_PATTERN.test(options.companyId)) {
      throw new FileValidationError("Invalid companyId for FileAccessGuard", {
        companyId: options?.companyId,
      });
    }
    this.companyId = options.companyId;
    this.identity = options.identity;
    this.hierarchy = options.hierarchy;
    this.compliance = options.compliance;
    this.ledger = options.ledger;
    this.getSharesForFile = options.getSharesForFile;
  }

  public static resolveTokenPayload(
    raw: CapBACAuthorityToken | string
  ): CapBACAuthorityToken | null {
    return parseCapBACHeaderOrObject(raw);
  }

  public isAdminOrExecutiveActor(actorId: string): boolean {
    const actor = this.identity.getActor(actorId);
    if (!actor || actor.tenantId !== this.companyId) return false;
    const effective = this.identity.resolveEffectiveRoles(actor.actorId);
    const allRoles = new Set([...actor.assignedRoles, ...effective]);
    for (const r of allRoles) {
      if (r === "*" || r === "admin" || r === "role:admin" || r === "role:executive:board_member") {
        return true;
      }
      const node = this.identity.roleGraph.getRole(r);
      if (node?.permittedActions.includes("*")) {
        return true;
      }
    }
    return false;
  }

  public isViewerOnlyActorById(actorId: string): boolean {
    const actor = this.identity.getActor(actorId);
    if (!actor || actor.tenantId !== this.companyId) return false;
    return this.isViewerOnlyActor(actor);
  }

  public hasScopedWriteGrant(actorId: string, file: FileNode): boolean {
    const scope = file.scope;
    return this.getSharesForFile?.(file.id).some(grant => grant.granteeActorId === actorId && !grant.revokedAt &&
      grant.grantedInScope?.companyId === scope.companyId && grant.grantedInScope.workspaceId === scope.workspaceId &&
      grant.grantedInScope.projectId === scope.projectId && grant.permissions.includes("write") &&
      (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now()) &&
      (this.identity.isActionPermitted(grant.grantedByActorId, "core:manage-members") || (scope.level === "company" ?
        this.identity.isActionPermitted(grant.grantedByActorId, "files:share") :
        this.hierarchy?.isActionPermitted(grant.grantedByActorId, "files:share", scope)))) ?? false;
  }

  public hasScopedBindingForActor(actorId: string, scope: HierarchyScope): boolean {
    return this.hasScopedBindingCovering(actorId, scope);
  }

  private hasAuthorityForActionPattern(issuer: ActorIdentity, actionPattern: string): boolean {
    if (actionPattern === "*") {
      return (
        this.hasRoleRBACPermission(issuer, "files:create") &&
        this.hasRoleRBACPermission(issuer, "deployments:promote")
      );
    }
    if (actionPattern === "files:*") {
      return this.hasRoleRBACPermission(issuer, "files:create");
    }
    if (actionPattern.startsWith("files:")) {
      return this.hasRoleRBACPermission(issuer, actionPattern as FileAction);
    }
    if (actionPattern === "deployments:*" || actionPattern === "deployments:promote") {
      return this.hasRoleRBACPermission(issuer, "deployments:promote");
    }
    return this.identity.isActionPermitted(issuer.actorId, actionPattern);
  }

  /**
   * Registers a verified delegable CapBAC token in this guard's lineage store
   * so child tokens referencing its `tokenId` can be verified without embedding
   * the full ancestor array on every call.
   */
  public registerDelegableToken(
    rawToken: CapBACAuthorityToken | string,
    tokenChain?: Array<CapBACAuthorityToken | string>
  ): CapBACAuthorityToken {
    const { token, chain } = parseCapBACPayloadWithChain(rawToken, tokenChain);
    if (!token || !token.tokenId || !token.signature || !token.issuerActorId || !token.issuerKeyId) {
      throw new FileValidationError("Invalid or incomplete CapBAC token for registration");
    }
    if (token.audienceTenantId !== this.companyId) {
      throw new FileTenantIsolationError(
        `CapBAC token audienceTenantId "${token.audienceTenantId}" does not match tenant "${this.companyId}"`,
        { expectedCompanyId: this.companyId, actualCompanyId: token.audienceTenantId }
      );
    }

    const issuer = this.identity.getActor(token.issuerActorId);
    if (!issuer || issuer.tenantId !== this.companyId) {
      throw new FileAccessDeniedError(
        `CapBAC token issuer "${token.issuerActorId}" not found in tenant "${this.companyId}"`
      );
    }

    const validFromMs = typeof token.validFrom === "string" ? Date.parse(token.validFrom) : NaN;
    const validUntilMs = typeof token.validUntil === "string" ? Date.parse(token.validUntil) : NaN;
    if (!Number.isFinite(validFromMs) || !Number.isFinite(validUntilMs) || validFromMs > validUntilMs) {
      throw new FileAccessDeniedError("CapBAC token contains invalid validFrom/validUntil timestamps");
    }

    const verifyRes = this.identity.verifyCapBACToken(token, token.actionPattern);
    if (!verifyRes.isValid) {
      throw new FileAccessDeniedError(verifyRes.reason || "CapBAC token cryptographic verification failed");
    }

    if (!token.parentTokenId) {
      if (!this.hasAuthorityForActionPattern(issuer, token.actionPattern)) {
        throw new FileAccessDeniedError(
          `Root CapBAC issuer "${issuer.actorId}" lacks RBAC authority for "${token.actionPattern}"`
        );
      }
    } else {
      const repAction: FileAction =
        token.actionPattern === "deployments:promote" || token.actionPattern === "deployments:*"
          ? "deployments:promote"
          : token.actionPattern === "files:read"
          ? "files:read"
          : "files:create";
      const subjectActor = this.identity.getActor(token.subjectActorId);
      if (!subjectActor || subjectActor.tenantId !== this.companyId) {
        throw new FileAccessDeniedError(
          `CapBAC token subject "${token.subjectActorId}" not found in tenant "${this.companyId}"`
        );
      }
      const fp = this.computeFootprintKeys(repAction, { level: "company", companyId: this.companyId });
      const check = this.verifyCapBACTokenStrict(
        token,
        subjectActor,
        repAction,
        fp,
        undefined,
        chain,
        { skipFootprintScopeCheck: true }
      );
      if (!check.valid) {
        throw new FileAccessDeniedError(check.reason);
      }
    }

    const cloned: CapBACAuthorityToken = JSON.parse(JSON.stringify(token));
    this.registeredDelegableTokens.set(cloned.tokenId, cloned);
    return cloned;
  }

  private assertScopeSafe(scope: HierarchyScope, label: string = "scope"): void {
    const parsed = HierarchyScopeSchema.safeParse(scope);
    if (!parsed.success) {
      throw new FileValidationError(
        `Invalid ${label}: ${parsed.error.issues[0]?.message}`,
        { issues: parsed.error.issues }
      );
    }

    if (parsed.data.companyId !== this.companyId) {
      throw new FileTenantIsolationError(
        `Tenant isolation violation on ${label}: expected "${this.companyId}", got "${parsed.data.companyId}"`,
        { expectedCompanyId: this.companyId, actualCompanyId: parsed.data.companyId }
      );
    }

    try {
      assertNoPathTraversal(parsed.data.companyId);
      if (parsed.data.workspaceId) assertNoPathTraversal(parsed.data.workspaceId);
      if (parsed.data.projectId) assertNoPathTraversal(parsed.data.projectId);
      const statePath = buildStatePath(parsed.data, "files");
      if (!isPathInScope(statePath, parsed.data)) {
        throw new FilePathTraversalError(`State path "${statePath}" escapes ${label} boundary`, {
          statePath,
          scope: parsed.data,
        });
      }
    } catch (err) {
      if (err instanceof FilePathTraversalError) throw err;
      if (err instanceof HierarchyValidationError) {
        throw new FilePathTraversalError(err.message, { label, scope: parsed.data });
      }
      throw err;
    }
  }

  private assertFilePathsSafe(file: FileNode): void {
    try {
      assertNoPathTraversal(file.name);
      if (file.name.includes("/")) {
        throw new FilePathTraversalError(`Illegal slash in file name "${file.name}"`, {
          fileId: file.id,
        });
      }
      const cleanPath = file.path.replace(/^\/+/, "");
      if (cleanPath) {
        assertNoPathTraversal(cleanPath);
      }
    } catch (err) {
      if (err instanceof FilePathTraversalError) throw err;
      if (err instanceof HierarchyValidationError) {
        throw new FilePathTraversalError(err.message, { fileId: file.id, path: file.path });
      }
      throw err;
    }
  }

  private computeFootprintKeys(
    action: FileAction,
    scope: HierarchyScope,
    resourceId?: string
  ): { primaryKey: string; hierarchyKey: string } {
    const domainPrefix = action === "deployments:promote" ? "deployments" : "files";
    const scopeSeg =
      scope.level === "project"
        ? scope.projectId!
        : scope.level === "workspace"
        ? scope.workspaceId!
        : this.companyId;
    const targetSeg = resourceId || "_";
    const primaryKey = `${domainPrefix}/${scopeSeg}/${targetSeg}`;
    try {
      const hierarchyKey = buildStatePath(scope, `${domainPrefix}/${targetSeg}`);
      return { primaryKey, hierarchyKey };
    } catch (err) {
      if (err instanceof HierarchyValidationError) {
        throw new FilePathTraversalError(err.message, { action, scope, resourceId });
      }
      throw err;
    }
  }

  private hasExplicitRoleGraphDenial(
    actor: ActorIdentity,
    action: FileAction,
    options?: { ignoreStandardViewerRoles?: boolean }
  ): boolean {
    const effective = this.identity.resolveEffectiveRoles(actor.actorId);
    for (const roleId of effective) {
      if (options?.ignoreStandardViewerRoles && isViewerRoleId(roleId)) {
        continue;
      }
      const node = this.identity.roleGraph.getRole(roleId);
      if (!node?.deniedActions || node.deniedActions.length === 0) continue;
      for (const denied of node.deniedActions) {
        if (RoleGraph.matchesAction(denied, action)) {
          return true;
        }
      }
    }
    return false;
  }

  private hasRoleRBACPermission(actor: ActorIdentity, action: FileAction): boolean {
    if (this.hasExplicitRoleGraphDenial(actor, action)) {
      return false;
    }

    if (this.identity.isActionPermitted(actor.actorId, action)) {
      return true;
    }

    const effective = this.identity.resolveEffectiveRoles(actor.actorId);
    const allRoleIds = new Set<string>([...actor.assignedRoles, ...effective]);

    for (const roleId of allRoleIds) {
      if (FULL_ADMIN_DEV_ROLES.has(roleId)) {
        return true;
      }
    }

    if (action !== "deployments:promote") {
      for (const roleId of allRoleIds) {
        if (COLLABORATOR_ROLES.has(roleId)) {
          return true;
        }
      }
    }

    if (action === "files:read") {
      for (const roleId of allRoleIds) {
        if (isViewerRoleId(roleId)) {
          return true;
        }
      }
    }

    return false;
  }

  public isViewerOnlyActor(actor: ActorIdentity): boolean {
    const effective = this.identity.resolveEffectiveRoles(actor.actorId);
    const allRoleIds = Array.from(new Set<string>([...actor.assignedRoles, ...effective]));
    if (allRoleIds.length === 0) return false;

    const hasBroadRole = allRoleIds.some((r) => {
      if (FULL_ADMIN_DEV_ROLES.has(r) || COLLABORATOR_ROLES.has(r)) return true;
      const node = this.identity.roleGraph.getRole(r);
      if (!node || isViewerRoleId(r)) return false;
      return node.permittedActions.some(
        (p) => p === "*" || p === "files:*" || p.startsWith("files:") && p !== "files:read"
      );
    });

    if (hasBroadRole) return false;

    return allRoleIds.some((r) => isViewerRoleId(r));
  }

  private hasScopedBindingCovering(actorId: string, scope: HierarchyScope): boolean {
    if (!this.hierarchy) return false;
    const eng = this.hierarchy.attenuationEngine;
    if (scope.level === "project") {
      if (eng.getActorBindingsInScope(actorId, scope).length > 0) return true;
      if (scope.workspaceId) {
        const wsScope: HierarchyScope = {
          level: "workspace",
          companyId: scope.companyId,
          workspaceId: scope.workspaceId,
        };
        if (eng.getActorBindingsInScope(actorId, wsScope).length > 0) return true;
      }
      return false;
    }
    if (scope.level === "workspace") {
      return eng.getActorBindingsInScope(actorId, scope).length > 0;
    }
    return false;
  }

  public findMatchingShareGrant(
    actor: ActorIdentity,
    file: FileNode,
    requiredPerm: FilePermission,
    shares: FileShareGrant[],
    nowMs: number = Date.now()
  ): FileShareGrant | undefined {
    const effectiveRoles = this.identity.resolveEffectiveRoles(actor.actorId);
    const allRoles = new Set([...actor.assignedRoles, ...effectiveRoles]);

    for (const grant of shares) {
      if (grant.companyId !== this.companyId) continue;
      if (grant.fileId !== file.id) continue;
      if (!isShareGrantActive(grant, nowMs)) continue;
      if (!grant.permissions.includes(requiredPerm)) continue;

      if (grant.granteeActorId && grant.granteeActorId !== actor.actorId) {
        continue;
      }
      if (grant.granteeRoleId && !allRoles.has(grant.granteeRoleId)) {
        continue;
      }

      if (!grant.granteeActorId && !grant.granteeRoleId) {
        if (grant.targetProjectId) {
          const targetScope: HierarchyScope = {
            level: "project",
            companyId: this.companyId,
            workspaceId: grant.targetWorkspaceId ?? file.scope.workspaceId,
            projectId: grant.targetProjectId,
          };
          if (!this.hasScopedBindingCovering(actor.actorId, targetScope)) {
            continue;
          }
        } else if (grant.targetWorkspaceId) {
          const targetScope: HierarchyScope = {
            level: "workspace",
            companyId: this.companyId,
            workspaceId: grant.targetWorkspaceId,
          };
          if (!this.hasScopedBindingCovering(actor.actorId, targetScope)) {
            continue;
          }
        }
      }

      return grant;
    }

    return undefined;
  }

  private verifyCapBACTokenStrict(
    rawToken: CapBACAuthorityToken | string,
    actor: ActorIdentity,
    action: FileAction,
    footprintKeys: { primaryKey: string; hierarchyKey: string },
    resourceId?: string,
    extraChain?: Array<CapBACAuthorityToken | string>,
    options?: { skipFootprintScopeCheck?: boolean }
  ): { valid: true; token: CapBACAuthorityToken } | { valid: false; reason: string; isTenantViolation?: boolean } {
    const { token, chain } = parseCapBACPayloadWithChain(rawToken, extraChain);
    if (!token || !token.tokenId || !token.signature || !token.issuerActorId || !token.issuerKeyId) {
      return { valid: false, reason: "Malformed or incomplete CapBAC token payload" };
    }

    const chainMap = new Map<string, CapBACAuthorityToken>();
    for (const [id, regTok] of this.registeredDelegableTokens.entries()) {
      chainMap.set(id, regTok);
    }
    for (const anc of chain) {
      if (anc.tokenId && anc.tokenId !== token.tokenId) {
        chainMap.set(anc.tokenId, anc);
      }
    }

    const verifySingleAndLineage = (
      current: CapBACAuthorityToken,
      expectedSubjectActorId: string,
      depth: number,
      visited: Set<string>
    ): { valid: true } | { valid: false; reason: string; isTenantViolation?: boolean } => {
      if (!current || !current.tokenId || !current.signature || !current.issuerActorId || !current.issuerKeyId) {
        return { valid: false, reason: "Malformed or incomplete CapBAC token payload" };
      }
      if (visited.has(current.tokenId)) {
        return { valid: false, reason: `CapBAC token delegation cycle detected at "${current.tokenId}"` };
      }
      if (depth > 16) {
        return { valid: false, reason: "CapBAC token delegation chain exceeds maximum depth" };
      }
      visited.add(current.tokenId);

      if (current.subjectActorId !== expectedSubjectActorId) {
        return {
          valid: false,
          reason: `CapBAC token subjectActorId "${current.subjectActorId}" does not match actor "${expectedSubjectActorId}"`,
        };
      }

      if (!current.audienceTenantId) {
        return { valid: false, reason: "CapBAC token missing required audienceTenantId" };
      }
      if (current.audienceTenantId !== this.companyId) {
        return {
          valid: false,
          isTenantViolation: true,
          reason: `CapBAC token audienceTenantId "${current.audienceTenantId}" does not match tenant "${this.companyId}"`,
        };
      }

      if (!Number.isInteger(current.delegationDepth) || current.delegationDepth < 0) {
        return { valid: false, reason: "CapBAC token delegationDepth must be a non-negative integer" };
      }

      // Close NaN timestamp bypass in CapBACAttenuator.verifyToken
      const validFromMs = typeof current.validFrom === "string" ? Date.parse(current.validFrom) : NaN;
      const validUntilMs = typeof current.validUntil === "string" ? Date.parse(current.validUntil) : NaN;
      if (!Number.isFinite(validFromMs) || !Number.isFinite(validUntilMs)) {
        return { valid: false, reason: "CapBAC token contains invalid or non-finite validFrom/validUntil timestamp" };
      }
      if (validFromMs > validUntilMs) {
        return { valid: false, reason: "CapBAC token validFrom exceeds validUntil" };
      }

      const issuer = this.identity.getActor(current.issuerActorId);
      if (!issuer || issuer.tenantId !== this.companyId) {
        return {
          valid: false,
          reason: `CapBAC token issuer "${current.issuerActorId}" not found in tenant "${this.companyId}"`,
        };
      }

      const key = issuer.keys.find((k) => k.keyId === current.issuerKeyId);
      if (!key) {
        return {
          valid: false,
          reason: `CapBAC token issuerKeyId "${current.issuerKeyId}" not found for issuer "${current.issuerActorId}"`,
        };
      }
      if (key.state !== "active") {
        return {
          valid: false,
          reason: `CapBAC token issuer key "${current.issuerKeyId}" is ${key.state}`,
        };
      }

      const nowMs = Date.now();
      const keyValidFromMs = Date.parse(key.validFrom);
      if (!Number.isFinite(keyValidFromMs) || keyValidFromMs > nowMs + 300_000) {
        return { valid: false, reason: `Issuer key "${key.keyId}" is not yet valid` };
      }
      if (key.validUntil) {
        const keyValidUntilMs = Date.parse(key.validUntil);
        if (!Number.isFinite(keyValidUntilMs) || keyValidUntilMs + 300_000 < nowMs) {
          return { valid: false, reason: `Issuer key "${key.keyId}" has expired` };
        }
      }

      if (this.hasExplicitRoleGraphDenial(issuer, action)) {
        return {
          valid: false,
          reason: `CapBAC issuer "${issuer.actorId}" is explicitly denied "${action}" in RoleGraph`,
        };
      }

      if (action !== "files:read" && this.isViewerOnlyActor(issuer)) {
        return {
          valid: false,
          reason: `Read-only viewer issuer "${issuer.actorId}" cannot delegate "${action}"`,
        };
      }

      // Segment-boundary stateFootprintScope matching (canonical `files/...` + hierarchy `buildStatePath`)
      let matchedFootprintKey: string | undefined = footprintKeys.primaryKey;
      const scopePrefixes = current.constraints?.stateFootprintScope;
      if (!options?.skipFootprintScopeCheck && Array.isArray(scopePrefixes) && scopePrefixes.length > 0) {
        if (scopePrefixes.some((p) => matchesFootprintPrefix(footprintKeys.primaryKey, p))) {
          matchedFootprintKey = footprintKeys.primaryKey;
        } else if (scopePrefixes.some((p) => matchesFootprintPrefix(footprintKeys.hierarchyKey, p))) {
          matchedFootprintKey = footprintKeys.hierarchyKey;
        } else {
          return {
            valid: false,
            reason: `Footprint key "${footprintKeys.primaryKey}" is outside token stateFootprintScope`,
          };
        }
      } else if (options?.skipFootprintScopeCheck) {
        matchedFootprintKey = undefined;
      }

      const verifyRes = this.identity.verifyCapBACToken(current, action, {
        resourceId,
        footprintKey: matchedFootprintKey,
      });
      if (!verifyRes.isValid) {
        return {
          valid: false,
          reason: verifyRes.reason || "CapBAC token cryptographic verification failed",
        };
      }

      // Authority & lineage check: NEVER accept an unverified parentTokenId string alone
      if (!current.parentTokenId) {
        if (!this.hasRoleRBACPermission(issuer, action)) {
          return {
            valid: false,
            reason: `Root CapBAC issuer "${issuer.actorId}" lacks RBAC authority for "${action}"`,
          };
        }
        return { valid: true };
      }

      if (this.identity.isTokenRevoked(current.parentTokenId)) {
        return {
          valid: false,
          reason: `Parent token '${current.parentTokenId}' in lineage has been revoked`,
        };
      }

      const parent = chainMap.get(current.parentTokenId);
      if (parent) {
        if (parent.subjectActorId !== current.issuerActorId) {
          return {
            valid: false,
            reason: `Parent token "${parent.tokenId}" subject "${parent.subjectActorId}" does not match child issuer "${current.issuerActorId}"`,
          };
        }
        if (parent.audienceTenantId !== current.audienceTenantId) {
          return {
            valid: false,
            isTenantViolation: parent.audienceTenantId !== this.companyId,
            reason: `Parent token "${parent.tokenId}" tenant "${parent.audienceTenantId}" does not match child tenant "${current.audienceTenantId}"`,
          };
        }
        if (!Number.isInteger(parent.delegationDepth) || parent.delegationDepth <= current.delegationDepth) {
          return {
            valid: false,
            reason: `Delegated token "${current.tokenId}" delegationDepth (${current.delegationDepth}) must be strictly less than parent (${parent.delegationDepth})`,
          };
        }

        const parentValidUntilMs = typeof parent.validUntil === "string" ? Date.parse(parent.validUntil) : NaN;
        if (!Number.isFinite(parentValidUntilMs) || validUntilMs > parentValidUntilMs) {
          return {
            valid: false,
            reason: `Delegated token "${current.tokenId}" expiration exceeds parent token "${parent.tokenId}"`,
          };
        }

        if (!CapBACAttenuationEngine.doesParentPatternSubsume(parent.actionPattern, current.actionPattern)) {
          return {
            valid: false,
            reason: `Delegated token actionPattern "${current.actionPattern}" is not subsumed by parent "${parent.actionPattern}"`,
          };
        }

        const pConst = parent.constraints ?? {};
        const cConst = current.constraints ?? {};
        if (pConst.maxAmount !== undefined) {
          if (cConst.maxAmount === undefined || cConst.maxAmount > pConst.maxAmount) {
            return {
              valid: false,
              reason: `Delegated token maxAmount exceeds parent token "${parent.tokenId}" limit`,
            };
          }
        }
        if (Array.isArray(pConst.resourceIds) && pConst.resourceIds.length > 0) {
          if (
            !Array.isArray(cConst.resourceIds) ||
            cConst.resourceIds.length === 0 ||
            cConst.resourceIds.some((r) => !pConst.resourceIds!.includes(r))
          ) {
            return {
              valid: false,
              reason: `Delegated token resourceIds widen parent token "${parent.tokenId}" restrictions`,
            };
          }
        }
        if (Array.isArray(pConst.allowedCounterparties) && pConst.allowedCounterparties.length > 0) {
          if (
            !Array.isArray(cConst.allowedCounterparties) ||
            cConst.allowedCounterparties.length === 0 ||
            cConst.allowedCounterparties.some((cp) => !pConst.allowedCounterparties!.includes(cp))
          ) {
            return {
              valid: false,
              reason: `Delegated token allowedCounterparties widen parent token "${parent.tokenId}" restrictions`,
            };
          }
        }
        if (Array.isArray(pConst.stateFootprintScope) && pConst.stateFootprintScope.length > 0) {
          if (
            !Array.isArray(cConst.stateFootprintScope) ||
            cConst.stateFootprintScope.length === 0 ||
            cConst.stateFootprintScope.some(
              (childPrefix) =>
                !pConst.stateFootprintScope!.some((parentPrefix) =>
                  matchesFootprintPrefix(childPrefix, parentPrefix)
                )
            )
          ) {
            return {
              valid: false,
              reason: `Delegated token stateFootprintScope widens parent token "${parent.tokenId}"`,
            };
          }
        }

        return verifySingleAndLineage(parent, current.issuerActorId, depth + 1, visited);
      }

      // No verified parent token / tokenChain available: NEVER trust arbitrary parentTokenId string alone.
      // Require the issuer themselves to hold RBAC authority for the requested action.
      if (!this.hasRoleRBACPermission(issuer, action)) {
        return {
          valid: false,
          reason: `CapBAC issuer "${issuer.actorId}" lacks RBAC authority for "${action}" and no verified parent token lineage was provided for parentTokenId "${current.parentTokenId}"`,
        };
      }

      return { valid: true };
    };

    const res = verifySingleAndLineage(token, actor.actorId, 0, new Set<string>());
    if (!res.valid) {
      return res;
    }
    return { valid: true, token };
  }

  private recordComplianceAccess(params: {
    kernelActor: Actor;
    action: FileAction;
    footprintKey: string;
    allowed: boolean;
    purpose?: string;
    reason?: string;
  }): void {
    try {
      if (this.compliance) {
        void this.compliance.logAccess({
          companyId: this.companyId,
          accessorActor: params.kernelActor,
          queryFilter: {
            companyId: this.companyId,
            actorId: params.kernelActor.id,
            actorType: params.kernelActor.type,
            actionNames: [params.action],
            stateFootprintKeys: [params.footprintKey],
          },
          resultCount: params.allowed ? 1 : 0,
          purpose: params.purpose ?? params.action,
        });
      }
      if (!params.allowed && this.ledger) {
        this.ledger.append("FILE_ACCESS_DENIED", {
          companyId: this.companyId,
          actorId: params.kernelActor.id,
          action: params.action,
          footprintKey: params.footprintKey,
          reason: params.reason ?? "Access denied",
        });
      }
    } catch {
      // Never allow audit logging failures to alter an authorization outcome
    }
  }

  public authorizeSync(params: AuthorizeFileParams): FileAccessDecision {
    const { actorCtx, action, scope, file, targetScope, resourceId, purpose } = params;

    // 1. Validate scopes & file paths first (400 traversal / 403 tenant isolation)
    this.assertScopeSafe(scope, "scope");
    if (targetScope) {
      this.assertScopeSafe(targetScope, "targetScope");
    }
    if (file) {
      if (file.companyId !== this.companyId) {
        throw new FileTenantIsolationError(
          `Tenant isolation violation: file "${file.id}" belongs to "${file.companyId}", not "${this.companyId}"`,
          { expectedCompanyId: this.companyId, actualCompanyId: file.companyId, fileId: file.id }
        );
      }
      this.assertFilePathsSafe(file);
    }

    const effectiveResourceId = resourceId ?? file?.id;
    const footprintKeys = this.computeFootprintKeys(action, scope, effectiveResourceId);

    const syntheticActor: Actor = {
      id: actorCtx?.actorId || "anonymous",
      type: "system",
      name: actorCtx?.actorId || "anonymous",
      companyId: this.companyId,
      roles: [],
    };

    // 2. Actor existence & tenant isolation (fail-closed)
    if (!actorCtx || !actorCtx.actorId || !actorCtx.actorId.trim()) {
      const reason = "Authentication required: missing actor context";
      this.recordComplianceAccess({
        kernelActor: syntheticActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: false,
        purpose,
        reason,
      });
      throw new FileAccessDeniedError(reason, { action });
    }

    if (actorCtx.companyId !== undefined && actorCtx.companyId !== this.companyId) {
      const reason = `Tenant isolation violation: actor context companyId "${actorCtx.companyId}" does not match "${this.companyId}"`;
      this.recordComplianceAccess({
        kernelActor: syntheticActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: false,
        purpose: actorCtx.purpose ?? purpose,
        reason,
      });
      throw new FileTenantIsolationError(reason, {
        expectedCompanyId: this.companyId,
        actualCompanyId: actorCtx.companyId,
        actorId: actorCtx.actorId,
      });
    }

    const actor = this.identity.getActor(actorCtx.actorId);
    if (!actor) {
      const reason = `Actor "${actorCtx.actorId}" is not registered in company "${this.companyId}"`;
      this.recordComplianceAccess({
        kernelActor: syntheticActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: false,
        purpose: actorCtx.purpose ?? purpose,
        reason,
      });
      throw new FileAccessDeniedError(reason, {
        actorId: actorCtx.actorId,
        companyId: this.companyId,
      });
    }

    if (actor.tenantId !== this.companyId) {
      const reason = `Tenant isolation violation: actor "${actor.actorId}" belongs to "${actor.tenantId}"`;
      this.recordComplianceAccess({
        kernelActor: toKernelActor(actor, this.companyId),
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: false,
        purpose: actorCtx.purpose ?? purpose,
        reason,
      });
      throw new FileTenantIsolationError(reason, {
        expectedCompanyId: this.companyId,
        actualCompanyId: actor.tenantId,
        actorId: actor.actorId,
      });
    }

    const kernelActor = toKernelActor(actor, this.companyId);

    const deny = (reason: string, details: Record<string, unknown> = {}, isTenant = false): never => {
      this.recordComplianceAccess({
        kernelActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: false,
        purpose: actorCtx.purpose ?? purpose,
        reason,
      });
      if (isTenant) {
        throw new FileTenantIsolationError(reason, details);
      }
      throw new FileAccessDeniedError(reason, { actorId: actor.actorId, action, ...details });
    };

    // 3. Verify CapBAC token if supplied (intersection cap — never bypasses RoleGraph denials)
    let capbacVerified = false;
    if (actorCtx.capbacToken !== undefined) {
      const tokenCheck = this.verifyCapBACTokenStrict(
        actorCtx.capbacToken,
        actor,
        action,
        footprintKeys,
        effectiveResourceId,
        actorCtx.tokenChain
      );
      if (!tokenCheck.valid) {
        deny(tokenCheck.reason, {}, Boolean(tokenCheck.isTenantViolation));
      }
      capbacVerified = true;
    }

    // 4. Evaluate RoleGraph explicit denials across non-viewer roles
    const isViewerOnly = this.isViewerOnlyActor(actor);
    if (this.hasExplicitRoleGraphDenial(actor, action, { ignoreStandardViewerRoles: true })) {
      deny(`RoleGraph explicitly denies action "${action}" for actor "${actor.actorId}"`);
    }

    if (actorCtx.enforceScopedRoles) {
      const permits = (name: FileAction, at: HierarchyScope) =>
        this.identity.isActionPermitted(actor.actorId, "core:manage-members") ||
        (at.level === "company"
          ? this.identity.isActionPermitted(actor.actorId, name)
          : this.hierarchy?.isActionPermitted(actor.actorId, name, at));
      const writeGrant = action === "files:update" && file && permits("files:read", scope) &&
        this.hasScopedWriteGrant(actor.actorId, file);
      if ((!permits(action, scope) && !writeGrant) || (targetScope && !permits("files:create", targetScope))) {
        deny(`Actor "${actor.actorId}" lacks authorization for "${action}" in this scope`);
      }
      this.recordComplianceAccess({ kernelActor, action, footprintKey: footprintKeys.primaryKey, allowed: true, purpose });
      return { allowed: true, actor, kernelActor, grantedVia: "role" };
    }

    // 5. Evaluate explicit FileShareGrant on the target file (zero caching -> instant revocation)
    const shares =
      params.shares ??
      (file && this.getSharesForFile ? this.getSharesForFile(file.id) : []);
    const sharePerm = mapActionToSharePermission(action);
    const matchedGrant =
      file && sharePerm
        ? this.findMatchingShareGrant(actor, file, sharePerm, shares)
        : undefined;

    // 6. For move/copy, verify targetScope write authority (including files:copy without explicit targetScope)
    if (action === "files:copy" || (action === "files:move" && targetScope)) {
      const effectiveTargetScope = targetScope ?? file?.scope ?? scope;
      if (isViewerOnly) {
        deny(`Read-only viewer "${actor.actorId}" cannot create/move/copy into target scope`);
      }
      if (action === "files:copy") {
        if (this.hasExplicitRoleGraphDenial(actor, "files:create", { ignoreStandardViewerRoles: true })) {
          deny(`RoleGraph explicitly denies action "files:create" on copy target for actor "${actor.actorId}"`);
        }
        if (!capbacVerified && !this.hasRoleRBACPermission(actor, "files:create")) {
          deny(`Actor "${actor.actorId}" lacks "files:create" permission required for "files:copy"`);
        }
      }
      if (actorCtx.capbacToken !== undefined) {
        const targetFp = this.computeFootprintKeys("files:create", effectiveTargetScope, effectiveResourceId);
        const targetTokenCheck = this.verifyCapBACTokenStrict(
          actorCtx.capbacToken,
          actor,
          action,
          targetFp,
          effectiveResourceId,
          actorCtx.tokenChain
        );
        if (!targetTokenCheck.valid) {
          deny(targetTokenCheck.reason, { targetScope: effectiveTargetScope }, Boolean(targetTokenCheck.isTenantViolation));
        }
      }
    }

    // 7. Determine authorization via owner, share grant, CapBAC token, or RBAC
    const hasRBAC = this.hasRoleRBACPermission(actor, action);
    const isOwner = Boolean(file && file.ownerActorId === actor.actorId);

    // If actor presented a valid CapBAC token:
    // - If actor has NO roles (`[]`) OR has RBAC permission OR is a collaborator granted an explicit CapBAC token:
    if (capbacVerified) {
      // Viewer-only actors still cannot escalate past read-only via RBAC-absent token unless valid token from authorized issuer?
      // Wait: if a viewer-only actor is explicitly denied in RoleGraph for mutations:
      if (isViewerOnly && action !== "files:read") {
        if (!matchedGrant) {
          deny(`Read-only viewer "${actor.actorId}" cannot perform "${action}"`);
        }
      }
      // If viewer-only reading a file, enforce scope isolation
      if (isViewerOnly && action === "files:read" && file) {
        if (!isOwner && !matchedGrant && !this.hasScopedBindingCovering(actor.actorId, file.scope)) {
          deny(`Viewer "${actor.actorId}" lacks scope binding or active share grant for file "${file.id}"`);
        }
      }
      // If actor has non-empty roles and is NOT granted via CapBAC for empty roles:
      // Ensure non-viewer actors with roles can't use a CapBAC token to bypass explicit role restrictions on deployments:promote?
      // Actually if a valid CapBAC token from an authorized issuer delegates `deployments:promote` to an actor, that's valid CapBAC delegation!
      if (actor.assignedRoles.length > 0 && !hasRBAC && action !== "deployments:promote" && !matchedGrant) {
        // Check if actor's roles are unknown/unmapped vs explicitly restricted
        const hasKnownRole = actor.assignedRoles.some(
          (r) =>
            FULL_ADMIN_DEV_ROLES.has(r) ||
            COLLABORATOR_ROLES.has(r) ||
            isViewerRoleId(r) ||
            Boolean(this.identity.roleGraph.getRole(r))
        );
        if (hasKnownRole && isViewerOnly) {
          deny(`Actor "${actor.actorId}" is not permitted to perform "${action}"`);
        }
      }

      this.recordComplianceAccess({
        kernelActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: true,
        purpose: actorCtx.purpose ?? purpose,
      });
      return {
        allowed: true,
        actor,
        kernelActor,
        grantedVia: "capbac",
      };
    }

    // Without CapBAC token:
    if (isViewerOnly) {
      if (action !== "files:read") {
        if (matchedGrant) {
          this.recordComplianceAccess({
            kernelActor,
            action,
            footprintKey: footprintKeys.primaryKey,
            allowed: true,
            purpose: actorCtx.purpose ?? purpose,
          });
          return {
            allowed: true,
            actor,
            kernelActor,
            grantedVia: "share_grant",
            matchedGrantId: matchedGrant.id,
          };
        }
        deny(`Read-only viewer "${actor.actorId}" is denied "${action}"`);
      }

      if (file) {
        if (isOwner) {
          this.recordComplianceAccess({
            kernelActor,
            action,
            footprintKey: footprintKeys.primaryKey,
            allowed: true,
            purpose: actorCtx.purpose ?? purpose,
          });
          return { allowed: true, actor, kernelActor, grantedVia: "owner" };
        }
        if (matchedGrant) {
          this.recordComplianceAccess({
            kernelActor,
            action,
            footprintKey: footprintKeys.primaryKey,
            allowed: true,
            purpose: actorCtx.purpose ?? purpose,
          });
          return {
            allowed: true,
            actor,
            kernelActor,
            grantedVia: "share_grant",
            matchedGrantId: matchedGrant.id,
          };
        }
        if (this.hasScopedBindingCovering(actor.actorId, file.scope)) {
          this.recordComplianceAccess({
            kernelActor,
            action,
            footprintKey: footprintKeys.primaryKey,
            allowed: true,
            purpose: actorCtx.purpose ?? purpose,
          });
          return { allowed: true, actor, kernelActor, grantedVia: "role" };
        }
        deny(`Viewer "${actor.actorId}" lacks active share grant or scope binding for file "${file.id}"`);
      }

      // Collection-level read for viewer (per-file filtering enforced by caller)
      this.recordComplianceAccess({
        kernelActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: true,
        purpose: actorCtx.purpose ?? purpose,
      });
      return { allowed: true, actor, kernelActor, grantedVia: "role" };
    }

    // Check explicit FileShareGrant if RBAC alone didn't authorize
    if (matchedGrant) {
      this.recordComplianceAccess({
        kernelActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: true,
        purpose: actorCtx.purpose ?? purpose,
      });
      return {
        allowed: true,
        actor,
        kernelActor,
        grantedVia: "share_grant",
        matchedGrantId: matchedGrant.id,
      };
    }

    if (hasRBAC) {
      this.recordComplianceAccess({
        kernelActor,
        action,
        footprintKey: footprintKeys.primaryKey,
        allowed: true,
        purpose: actorCtx.purpose ?? purpose,
      });
      return { allowed: true, actor, kernelActor, grantedVia: "role" };
    }

    deny(`Actor "${actor.actorId}" lacks authorization for "${action}"`);
    throw new FileAccessDeniedError(`Actor "${actor.actorId}" lacks authorization for "${action}"`, {
      actorId: actor.actorId,
      action,
    });
  }

  public async authorize(params: AuthorizeFileParams): Promise<FileAccessDecision> {
    return this.authorizeSync(params);
  }
}
