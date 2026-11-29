import {
  AppDefinition,
  AppDefinitionInput,
  AppDefinitionInputSchema,
  AppDefinitionSchema,
  AppTargetScope,
  AppLifecycleStatus,
} from "./types";
import { CryptographicLedger, type LedgerEntry } from "../crypto/ledger";
import { hashCanonical } from "../crypto/hasher";
import { RuntimeEventBus } from "../runtime/events";
import { EconaraDomainError } from "../kernel/errors";

import {
  AppNotFoundError,
  AppConflictError,
  AppDisabledError,
  UnauthorizedCapabilityError,
} from "./errors";

export {
  AppNotFoundError,
  AppConflictError,
  AppDisabledError,
  UnauthorizedCapabilityError,
};

export interface AppRegistryOptions {
  ledger?: CryptographicLedger;
  eventBus?: RuntimeEventBus;
}

export class AppRegistry {
  private readonly apps = new Map<string, AppDefinition>();
  private readonly ledger?: CryptographicLedger;
  private readonly eventBus?: RuntimeEventBus;

  constructor(options: AppRegistryOptions = {}) {
    this.ledger = options.ledger;
    this.eventBus = options.eventBus;
  }

  public restoreFromLedger(entries: readonly LedgerEntry[]): void {
    this.apps.clear();
    for (const { type, payload } of entries) {
      const id = String(payload.appId ?? "");
      if (type === "APP_INSTALLED" && payload.app) {
        const app = AppDefinitionSchema.parse(payload.app);
        this.apps.set(app.id, app);
      } else if (type === "APP_UNINSTALLED") {
        this.apps.delete(id);
      } else if (type === "APP_ENABLED" || type === "APP_DISABLED") {
        const app = this.apps.get(id);
        if (app) this.apps.set(id, {
          ...app, status: type === "APP_ENABLED" ? "active" : "disabled",
          updatedAt: typeof payload.timestamp === "string" ? payload.timestamp : app.updatedAt,
        });
      }
    }
  }

  /**
   * Computes deterministic SHA-256 integrity hash of canonical manifest fields and component source.
   */
  public computeIntegrityHash(input: {
    id: string;
    name: string;
    version: string;
    author: string;
    targetScope: AppTargetScope;
    requiredRoles: string[];
    requiredCapabilities: string[];
    componentSource: string;
  }): string {
    const payload = {
      id: input.id,
      name: input.name,
      version: input.version,
      author: input.author,
      targetScope: input.targetScope,
      requiredRoles: [...input.requiredRoles].sort(),
      requiredCapabilities: [...input.requiredCapabilities].sort(),
      componentSource: input.componentSource.trim(),
    };
    return hashCanonical(payload);
  }

  /**
   * Installs and registers a new BYOC app manifest.
   * Computes integrity hash and anchors transaction to CryptographicLedger.
   */
  public install(rawInput: AppDefinitionInput): AppDefinition {
    const validated = AppDefinitionInputSchema.parse(rawInput);

    if (this.apps.has(validated.id)) {
      throw new AppConflictError(validated.id);
    }

    const integrityHash = this.computeIntegrityHash(validated);
    const now = new Date().toISOString();

    const app: AppDefinition = {
      id: validated.id,
      name: validated.name,
      version: validated.version,
      author: validated.author,
      icon: validated.icon,
      description: validated.description,
      targetScope: validated.targetScope,
      requiredRoles: validated.requiredRoles,
      requiredCapabilities: validated.requiredCapabilities,
      componentSource: validated.componentSource,
      status: validated.status ?? "installed",
      integrityHash,
      installedAt: now,
      updatedAt: now,
      metadata: validated.metadata,
    };

    this.apps.set(app.id, app);

    if (this.ledger) {
      this.ledger.append("APP_INSTALLED", {
        appId: app.id,
        app,
        name: app.name,
        version: app.version,
        author: app.author,
        targetScope: app.targetScope,
        requiredRoles: app.requiredRoles,
        requiredCapabilities: app.requiredCapabilities,
        integrityHash: app.integrityHash,
        status: app.status,
        timestamp: now,
      });
    }

    if (this.eventBus) {
      this.eventBus.emit("app:installed", { app });
    }

    return { ...app };
  }

  /**
   * Uninstalls an app and records APP_UNINSTALLED block to ledger.
   */
  public uninstall(id: string): boolean {
    const existing = this.apps.get(id);
    if (!existing) {
      throw new AppNotFoundError(id);
    }

    const now = new Date().toISOString();
    this.apps.delete(id);

    if (this.ledger) {
      this.ledger.append("APP_UNINSTALLED", {
        appId: id,
        name: existing.name,
        version: existing.version,
        timestamp: now,
      });
    }

    if (this.eventBus) {
      this.eventBus.emit("app:uninstalled", { appId: id, name: existing.name });
    }

    return true;
  }

  /**
   * Enables an app, transitioning its status to active.
   */
  public enable(id: string): AppDefinition {
    const existing = this.apps.get(id);
    if (!existing) {
      throw new AppNotFoundError(id);
    }

    const previousStatus = existing.status;
    const now = new Date().toISOString();

    const updated: AppDefinition = {
      ...existing,
      status: "active",
      updatedAt: now,
    };

    this.apps.set(id, updated);

    if (this.ledger) {
      this.ledger.append("APP_ENABLED", {
        appId: id,
        previousStatus,
        status: "active",
        timestamp: now,
      });
    }

    if (this.eventBus) {
      this.eventBus.emit("app:enabled", { app: updated });
    }

    return { ...updated };
  }

  /**
   * Disables an app, blocking capability execution.
   */
  public disable(id: string): AppDefinition {
    const existing = this.apps.get(id);
    if (!existing) {
      throw new AppNotFoundError(id);
    }

    const previousStatus = existing.status;
    const now = new Date().toISOString();

    const updated: AppDefinition = {
      ...existing,
      status: "disabled",
      updatedAt: now,
    };

    this.apps.set(id, updated);

    if (this.ledger) {
      this.ledger.append("APP_DISABLED", {
        appId: id,
        previousStatus,
        status: "disabled",
        timestamp: now,
      });
    }

    if (this.eventBus) {
      this.eventBus.emit("app:disabled", { app: updated });
    }

    return { ...updated };
  }

  /**
   * Toggles an app between active and disabled.
   */
  public toggle(id: string): AppDefinition {
    const existing = this.apps.get(id);
    if (!existing) {
      throw new AppNotFoundError(id);
    }

    if (existing.status === "active") {
      return this.disable(id);
    } else {
      return this.enable(id);
    }
  }

  /**
   * Retrieves an app definition by ID.
   */
  public get(id: string): AppDefinition | undefined {
    const app = this.apps.get(id);
    return app ? { ...app } : undefined;
  }

  /**
   * Lists apps with optional filtering.
   */
  public list(filter?: {
    scope?: AppTargetScope;
    status?: AppLifecycleStatus;
  }): AppDefinition[] {
    let result = Array.from(this.apps.values());

    if (filter?.scope) {
      result = result.filter((app) => app.targetScope === filter.scope);
    }
    if (filter?.status) {
      result = result.filter((app) => app.status === filter.status);
    }

    return result.map((app) => ({ ...app }));
  }

}
