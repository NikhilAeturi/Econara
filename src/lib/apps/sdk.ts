import { AppDefinition, EconaraAppContext } from "./types";
import { AppDisabledError, UnauthorizedCapabilityError, CapBACTokenError } from "./errors";
import { RoleGraph } from "../identity/role-graph";
import { UnauthorizedError } from "../kernel/errors";
import type { WorldModel } from "../runtime/world-model";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import type { StateFootprintTracker } from "../runtime/state-footprint";
import { assertFootprintDisjoint } from "../runtime/state-footprint";
import type { Actor, OperationRecord, Resource } from "../kernel/types";
import type { CapBACAuthorityToken } from "../identity/types";
import type { HierarchyScope } from "../hierarchy/types";

export { CapBACTokenError };

export interface CreateEconaraAppContextOptions {
  app: AppDefinition;
  scope: HierarchyScope;
  actor?: Actor;
  user?: {
    actorId: string;
    name: string;
    roles: string[];
    trustLevel?: string;
    token?: CapBACAuthorityToken | null;
  };
  token?: CapBACAuthorityToken | null;
  worldModel?: WorldModel;
  runtime?: ManagedCompanyRuntime;
  footprintTracker?: StateFootprintTracker;
}

function generateUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

let defaultAppRuntime: ManagedCompanyRuntime | undefined;

export function setAppRuntime(runtime: ManagedCompanyRuntime): void {
  defaultAppRuntime = runtime;
}

export function getAppRuntime(): ManagedCompanyRuntime | undefined {
  if (defaultAppRuntime) return defaultAppRuntime;
  if (typeof window === "undefined") {
    try {
      const req = eval("require");
      const mod = req("../runtime-service");
      return mod.runtimeService?.runtime;
    } catch {}
  }
  return undefined;
}

/**
 * Returns the canonical state namespace prefix assigned to an application container.
 */
function getAppNamespacePrefix(scope: HierarchyScope, appId: string): string {
  if (scope.level === "project" && scope.projectId) {
    return `workspaces/${scope.workspaceId}/projects/${scope.projectId}/apps/${appId}/`;
  }
  if (scope.level === "workspace" && scope.workspaceId) {
    return `workspaces/${scope.workspaceId}/apps/${appId}/`;
  }
  return `companies/${scope.companyId}/apps/${appId}/`;
}

/**
 * Resolves a key within a container's hierarchical scope.
 * Strips leading slashes and directory traversal dots.
 * Absolute keys targeting root namespaces are preserved.
 */
function resolveScopedKey(scope: HierarchyScope, appId: string, rawKey: string): string {
  // Strip leading slashes and directory traversal dots
  const sanitizedKey = rawKey.replace(/^[\/\\]+/, "").replace(/\.\.[\/\\]/g, "");

  // If the key explicitly references an absolute root namespace
  if (
    rawKey.startsWith("/") ||
    sanitizedKey.startsWith("resources/") ||
    sanitizedKey.startsWith("companies/") ||
    sanitizedKey.startsWith("workspaces/") ||
    sanitizedKey.startsWith("global/")
  ) {
    return sanitizedKey;
  }

  return `${getAppNamespacePrefix(scope, appId)}${sanitizedKey}`;
}

// Fallback in-memory state map for client-side sandbox execution
const clientFallbackState = new Map<string, any>();
const clientFallbackVersions = new Map<string, number>();

/**
 * Creates an isolated EconaraAppContext injecting scoped WorldModel access,
 * CapBAC-guarded capability execution, and container events.
 */
export function createEconaraAppContext(options: CreateEconaraAppContextOptions): EconaraAppContext {
  const { app, scope } = options;

  // Resolve active runtime, worldModel, and tracker
  const runtime = options.runtime ?? getAppRuntime();
  const worldModel = options.worldModel ?? runtime?.worldModel;
  const tracker = options.footprintTracker ?? runtime?.footprintTracker;

  // Resolve user identity and roles
  const actorId = options.user?.actorId ?? options.actor?.id ?? "actor:guest";
  const actorName = options.user?.name ?? options.actor?.name ?? "Guest User";
  const roles = options.user?.roles ?? options.actor?.roles ?? [];
  const trustLevel =
    options.user?.trustLevel ??
    (options.actor?.metadata?.trustLevel as string | undefined) ??
    "restricted";
  const token = options.token ?? options.user?.token ?? null;

  const actor: Actor = options.actor ?? {
    id: actorId,
    type: "human",
    name: actorName,
    roles,
    companyId: scope.companyId,
    metadata: { trustLevel },
  };

  // Evaluate whether the current actor holds administrative or root CapBAC claims
  const isAdminOrRoot =
    roles.includes("*") ||
    roles.includes("role:admin") ||
    roles.includes("admin") ||
    roles.includes("role:root") ||
    roles.includes("role:executive:board_member");

  // Local State Footprint tracking for this container context
  const readKeysSet = new Set<string>();
  const writeKeysSet = new Set<string>();

  const appContext: EconaraAppContext = {
    // 1. Scoped WorldModel State Reader / Writer with State Footprint OCC
    worldModel: {
      getState<T = unknown>(key: string): T | undefined {
        const resolvedKey = resolveScopedKey(scope, app.id, key);
        readKeysSet.add(resolvedKey);
        if (worldModel) {
          return worldModel.getState<T>(resolvedKey);
        }
        return clientFallbackState.get(resolvedKey);
      },

      setState<T = unknown>(key: string, value: T): void {
        const resolvedKey = resolveScopedKey(scope, app.id, key);
        const scopedPrefix = getAppNamespacePrefix(scope, app.id);

        // Security Invariant: State mutations must be strictly restricted to the app's scoped namespace
        // unless the active actor holds explicit root or admin CapBAC authority.
        if (!isAdminOrRoot && !resolvedKey.startsWith(scopedPrefix)) {
          throw new UnauthorizedError(
            `App '${app.id}' is not authorized to mutate state outside its scoped namespace: '${resolvedKey}'. Required prefix: '${scopedPrefix}'`,
            {
              actorId: actor.id,
              actorRoles: roles,
              actionName: "worldModel:setState",
              details: { key, resolvedKey, scopedPrefix },
            }
          );
        }

        writeKeysSet.add(resolvedKey);

        const opId = `app-kv-${generateUUID().slice(0, 8)}`;
        if (worldModel) {
          if (tracker) {
            tracker.recordWrite(opId, resolvedKey, {
              before: worldModel.getState(resolvedKey) ?? null,
              after: value,
            });
          }
          worldModel.setState<T>(resolvedKey, value, opId);
        } else {
          clientFallbackState.set(resolvedKey, value);
          const curVer = clientFallbackVersions.get(resolvedKey) ?? 0;
          clientFallbackVersions.set(resolvedKey, curVer + 1);
        }
      },

      deleteState(key: string): void {
        const resolvedKey = resolveScopedKey(scope, app.id, key);
        const scopedPrefix = getAppNamespacePrefix(scope, app.id);

        // Security Invariant: State deletions must be strictly restricted to the app's scoped namespace
        // unless the active actor holds explicit root or admin CapBAC authority.
        if (!isAdminOrRoot && !resolvedKey.startsWith(scopedPrefix)) {
          throw new UnauthorizedError(
            `App '${app.id}' is not authorized to mutate state outside its scoped namespace: '${resolvedKey}'. Required prefix: '${scopedPrefix}'`,
            {
              actorId: actor.id,
              actorRoles: roles,
              actionName: "worldModel:deleteState",
              details: { key, resolvedKey, scopedPrefix },
            }
          );
        }

        writeKeysSet.add(resolvedKey);
        const opId = `app-kv-${generateUUID().slice(0, 8)}`;
        if (worldModel) {
          if (tracker) {
            tracker.recordWrite(opId, resolvedKey, {
              before: worldModel.getState(resolvedKey) ?? null,
              after: null,
            });
          }
          worldModel.deleteState(resolvedKey, opId);
        } else {
          clientFallbackState.delete(resolvedKey);
          const curVer = clientFallbackVersions.get(resolvedKey) ?? 0;
          clientFallbackVersions.set(resolvedKey, curVer + 1);
        }
      },

      getStateVersion(key: string): number {
        const resolvedKey = resolveScopedKey(scope, app.id, key);
        if (worldModel) {
          return worldModel.getStateVersion(resolvedKey);
        }
        return clientFallbackVersions.get(resolvedKey) ?? 0;
      },

      getResource(resourceId: string): Resource | undefined {
        if (worldModel) {
          return worldModel.getResource(resourceId);
        }
        return undefined;
      },

      listResources(): Resource[] {
        if (worldModel) {
          return worldModel.listResources();
        }
        return [];
      },

      getFootprint(): { readKeys: string[]; writeKeys: string[] } {
        return {
          readKeys: Array.from(readKeysSet),
          writeKeys: Array.from(writeKeysSet),
        };
      },
    },

    // 2. CapBAC Guarded Capability Invocation
    async executeCapability(actionName: string, input: unknown): Promise<OperationRecord> {
      // Step A: Status Gating (must be explicitly 'active' to execute capabilities)
      if (app.status !== "active") {
        throw new AppDisabledError(app.id);
      }

      // Step B: Manifest Capability Declaration Verification
      const isCapabilityDeclared =
        app.requiredCapabilities.includes(actionName) ||
        app.requiredCapabilities.some((cap) => RoleGraph.matchesAction(cap, actionName));

      if (!isCapabilityDeclared) {
        throw new UnauthorizedCapabilityError(app.id, actionName);
      }

      // Step C: Actor CapBAC Permission Verification
      const isAdminOrRoot =
        roles.includes("*") ||
        roles.includes("role:admin") ||
        roles.includes("admin") ||
        roles.includes("role:root") ||
        roles.includes("role:executive:board_member");

      let isActorAuthorized = isAdminOrRoot;

      // 1. Check CapBAC Authority Token if supplied
      if (token) {
        // Check token subject actor binding (prevent bearer token theft / confused deputy)
        if (token.subjectActorId && token.subjectActorId !== "*" && token.subjectActorId !== actor.id) {
          throw new CapBACTokenError(
            `CapBAC token subject actor mismatch: token bound to '${token.subjectActorId}', caller is '${actor.id}' (CapBAC token subject does not match active actor)`
          );
        }

        // Check token audience tenant binding
        if (token.audienceTenantId && token.audienceTenantId !== "*" && token.audienceTenantId !== scope.companyId) {
          throw new CapBACTokenError("CapBAC token audience does not match tenant company ID");
        }

        const nowMs = Date.now();
        const validUntilMs = new Date(token.validUntil).getTime();
        const validFromMs = new Date(token.validFrom).getTime();

        // Check temporal window (with 10-second clock skew tolerance)
        if (nowMs > validUntilMs + 10000 || nowMs < validFromMs - 10000) {
          throw new CapBACTokenError("CapBAC authority token has expired or is not yet valid");
        }

        // Check action pattern match
        if (!RoleGraph.matchesAction(token.actionPattern, actionName)) {
          throw new UnauthorizedError(
            `Action '${actionName}' does not match token action pattern '${token.actionPattern}'.`,
            {
              actorId: actor.id,
              actorRoles: roles,
              actionName,
              details: { tokenPattern: token.actionPattern },
            }
          );
        }

        // Check token constraints (e.g. maxAmount)
        if (token.constraints?.maxAmount !== undefined) {
          const inputAny = input as any;
          const candidateAmount =
            inputAny?.amountUsd ?? inputAny?.amount ?? inputAny?.value ?? inputAny?.dailyBudgetUsd;

          if (typeof candidateAmount === "number" && candidateAmount > token.constraints.maxAmount) {
            throw new UnauthorizedError(
              `Requested amount (${candidateAmount}) exceeds token maxAmount constraint (${token.constraints.maxAmount}).`,
              {
                actorId: actor.id,
                actorRoles: roles,
                actionName,
                details: { candidateAmount, maxAmount: token.constraints.maxAmount },
              }
            );
          }
        }

        isActorAuthorized = true;
      }

      // 2. If not already authorized via admin or token, verify actor roles against capability requirements
      if (!isActorAuthorized) {
        // Check if actor holds any of the app's required roles
        const hasAppRole = app.requiredRoles.some(
          (role) =>
            roles.includes(role) ||
            roles.some((userRole) => RoleGraph.matchesAction(userRole, role))
        );

        // Check if actor roles allow this specific action
        const hasActionRole = roles.some((userRole) =>
          RoleGraph.matchesAction(userRole, actionName)
        );

        // In addition, check action runtime capability policy if available
        let isPermittedByRuntime = false;
        if (runtime) {
          try {
            const cap = runtime.capabilities.getCapability(actionName);
            if (cap?.policy.whoMayRequest?.requiredRoles) {
              const reqRoles = cap.policy.whoMayRequest.requiredRoles;
              isPermittedByRuntime = reqRoles.some((req) =>
                roles.some((userRole) => RoleGraph.matchesAction(userRole, req) || userRole === req)
              );
            }
          } catch {
            // ignore lookup failure
          }
        }

        if (hasAppRole || hasActionRole || isPermittedByRuntime) {
          isActorAuthorized = true;
        }
      }

      if (!isActorAuthorized) {
        throw new UnauthorizedError(
          `Actor '${actor.id}' lacks required CapBAC roles to execute '${actionName}'.`,
          {
            actorId: actor.id,
            actorRoles: roles,
            actionName,
            requiredRoles: app.requiredRoles,
          }
        );
      }

      // Step D: Dispatch to ManagedCompanyRuntime FSM or API route
      if (runtime) {
        const opRecord = await runtime.requestOperation({
          actionName,
          actor,
          input,
          idempotencyKey: `app-${app.id}-${generateUUID()}`,
        });
        return opRecord;
      }

      // Client-side fallback: dispatch via HTTP API route
      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionName, actor, input }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Runtime execution failed");
      }
      return data.record || data;
    },

    // 3. Container-Scoped Event Subscriptions
    events: {
      subscribe(eventType: string, handler: (payload: any) => void): () => void {
        const bus = runtime?.eventBus;
        if (!bus) return () => {};

        const wrappedHandler = (eventPayload: any) => {
          if (eventPayload?._scope) {
            const evScope = eventPayload._scope as HierarchyScope;
            if (
              evScope.companyId !== scope.companyId ||
              (scope.workspaceId && evScope.workspaceId && evScope.workspaceId !== scope.workspaceId)
            ) {
              return;
            }
          }
          handler(eventPayload);
        };

        bus.on(eventType as any, wrappedHandler);
        return () => {
          bus.off(eventType as any, wrappedHandler);
        };
      },

      emit(eventType: string, payload: any): void {
        const bus = runtime?.eventBus;
        if (bus) {
          bus.emit(eventType as any, {
            ...payload,
            _appId: app.id,
            _scope: scope,
            _timestamp: new Date().toISOString(),
          });
        }
      },
    },

    // 4. Authenticated Actor & Claims
    user: {
      actorId: actor.id,
      name: actor.name,
      roles: [...actor.roles],
      trustLevel,
      token,
    },

    // 5. Container Hierarchy Scope
    scope,

    // 6. Installed App Metadata
    app: {
      id: app.id,
      name: app.name,
      version: app.version,
      status: app.status,
    },
  };

  return appContext;
}
