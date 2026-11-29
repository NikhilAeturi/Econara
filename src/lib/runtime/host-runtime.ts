import * as path from "node:path";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { KeyPair } from "../crypto/keys";
import { ManagedCompanyRuntime } from "./action-runtime";
import { FederatedNetwork } from "../network/mesh";
import { RuntimeEventBus, RuntimeEvent } from "./events";
import { acquireStorageWriter } from "./storage/writer";
import {
  CapabilityPack,
  CapabilityProvider,
} from "../kernel/capability-sdk";

export interface TenantConfig {
  name: string;
  currencyUnit?: string;
  metadata?: Record<string, unknown>;
  storageDir?: string;
}

export interface TenantEntry {
  companyId: string;
  name: string;
  config: TenantConfig;
  runtime: ManagedCompanyRuntime;
  createdAt: string;
}

/**
 * EnterpriseHostRuntime
 * 
 * Orchestrates multi-tenant sovereign enterprise runtime substrates concurrently.
 * Guarantees zero cross-tenant state leakage while allowing dynamic capability packs
 * to be mounted independently per enterprise.
 */
export class EnterpriseHostRuntime {
  private readonly tenants = new Map<string, TenantEntry>();
  private readonly mesh: FederatedNetwork;
  private readonly baseStorageDir?: string;
  private writer?: ReturnType<typeof acquireStorageWriter>;
  private readonly primarySigningKey?: { companyId: string; keyPair: KeyPair };
  public readonly eventBus: RuntimeEventBus;

  constructor(options: {
    baseStorageDir?: string;
    eventBus?: RuntimeEventBus;
    primarySigningKey?: { companyId: string; keyPair: KeyPair };
  } = {}) {
    this.mesh = new FederatedNetwork();
    this.baseStorageDir = options.baseStorageDir;
    this.eventBus = options.eventBus || new RuntimeEventBus();
    this.primarySigningKey = options.primarySigningKey;
  }

  public restoreTenantIndex(): void {
    if (!this.baseStorageDir) return;
    let index: Array<{ companyId: string; config: TenantConfig }>;
    try {
      index = JSON.parse(readFileSync(path.join(this.baseStorageDir, "tenants.json"), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of index) {
      if (!this.tenants.has(entry.companyId)) this.registerTenant(entry.companyId, entry.config);
    }
  }

  public acquireWriter(): void {
    if (!this.baseStorageDir || this.writer) return;
    mkdirSync(this.baseStorageDir, { recursive: true, mode: 0o700 });
    const writer = acquireStorageWriter(path.join(this.baseStorageDir, ".host-writer"));
    try {
      this.restoreTenantIndex();
      this.writer = writer;
    } catch (error) {
      writer.close();
      throw error;
    }
  }

  public persistTenantIndex(): void {
    if (!this.baseStorageDir) return;
    this.acquireWriter();
    const target = path.join(this.baseStorageDir, "tenants.json");
    const temporary = `${target}.${randomUUID()}.tmp`;
    const entries = Array.from(this.tenants.values(), ({ companyId, config }) => ({ companyId, config }));
    try {
      const file = openSync(temporary, "wx", 0o600);
      try {
        writeFileSync(file, JSON.stringify(entries));
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
      renameSync(temporary, target);
      const directory = openSync(this.baseStorageDir, "r");
      try {
        fsyncSync(directory);
      } finally {
        closeSync(directory);
      }
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  /**
   * Provisions and registers an isolated company runtime for a tenant.
   */
  public registerTenant(
    companyId: string,
    config: TenantConfig
  ): ManagedCompanyRuntime {
    if (!companyId || typeof companyId !== "string" || companyId.trim().length === 0) {
      throw new Error("companyId must be a non-empty string.");
    }
    const cleanId = companyId.trim();
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(cleanId)) throw new Error("Invalid tenant identifier.");

    if (this.tenants.has(cleanId)) {
      throw new Error(`Tenant "${cleanId}" is already registered on this host runtime.`);
    }

    const storageDir =
      config.storageDir ||
      (this.baseStorageDir ? path.join(this.baseStorageDir, cleanId) : undefined);

    const runtime = new ManagedCompanyRuntime(cleanId, {
      storageDir,
      companyName: config.name,
      functionalCurrency: config.currencyUnit,
      keyPair: this.primarySigningKey?.companyId === cleanId ? this.primarySigningKey.keyPair : undefined,
    });

    // Bridge all tenant events into host runtime event bus
    runtime.eventBus.on("*", (event: RuntimeEvent) => {
      this.eventBus.emitEvent(event);
    });

    const entry: TenantEntry = {
      companyId: cleanId,
      name: config.name,
      config: { ...config },
      runtime,
      createdAt: new Date().toISOString(),
    };

    this.tenants.set(cleanId, entry);
    return runtime;
  }

  public on<T extends RuntimeEvent = RuntimeEvent>(
    eventType: T["type"] | "*",
    listener: (event: T) => void
  ): this {
    this.eventBus.on(eventType, listener as (...args: any[]) => void);
    return this;
  }

  public off<T extends RuntimeEvent = RuntimeEvent>(
    eventType: T["type"] | "*",
    listener: (event: T) => void
  ): this {
    this.eventBus.off(eventType, listener as (...args: any[]) => void);
    return this;
  }

  /**
   * Retrieves the runtime for an existing tenant, or undefined if not found.
   */
  public getTenant(companyId: string): ManagedCompanyRuntime | undefined {
    return this.tenants.get(companyId)?.runtime;
  }

  /**
   * Retrieves the runtime for an existing tenant, or throws an error if missing.
   */
  public requireTenant(companyId: string): ManagedCompanyRuntime {
    const runtime = this.getTenant(companyId);
    if (!runtime) {
      throw new Error(`Tenant "${companyId}" not found on host runtime.`);
    }
    return runtime;
  }

  /**
   * Returns a list of all registered tenants.
   */
  public listTenants(): Array<{ companyId: string; name: string; metadata?: Record<string, unknown> }> {
    return Array.from(this.tenants.values()).map((t) => ({
      companyId: t.companyId,
      name: t.name,
      metadata: t.config.metadata,
    }));
  }

  /**
   * Removes a tenant from the host runtime.
   */
  public removeTenant(companyId: string): boolean {
    return this.tenants.delete(companyId);
  }

  /**
   * Dynamically loads a BYOC capability pack or provider into a specific tenant runtime.
   */
  public async loadCapabilityPack(
    companyId: string,
    packOrProvider: CapabilityPack | CapabilityProvider
  ): Promise<void> {
    const runtime = this.requireTenant(companyId);
    await runtime.registerCapabilityPack(packOrProvider);
  }

  /**
   * Returns the federated interconnect mesh.
   */
  public getMesh(): FederatedNetwork {
    return this.mesh;
  }

  /**
   * Closes all tenant storage handles cleanly.
   */
  public async close(): Promise<void> {
    const results = await Promise.allSettled(Array.from(this.tenants.values(), ({ runtime }) => runtime.close()));
    this.writer?.close();
    this.writer = undefined;
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }
}
