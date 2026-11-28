import { randomUUID } from "node:crypto";
import { Resource, ResourceReservation } from "../kernel/types";
import { ResourceExhaustedError, BOCValidationError } from "../kernel/errors";
import {
  CONSERVATION_EPSILON,
  validateResourceConservation,
  validateSettlementIntegrity,
} from "./invariants";
import { StateFootprintTracker } from "./state-footprint";
import { RuntimeEventBus } from "./events";

export interface WorldModelSnapshot {
  snapshotId: string;
  companyId: string;
  timestamp: string;
  resources: Record<string, Resource>;
  reservations: Record<string, ResourceReservation>;
  state: Record<string, unknown>;
  versions: Record<string, number>;
}

export class WorldModel {
  public readonly companyId: string;
  private resources = new Map<string, Resource>();
  private reservations = new Map<string, ResourceReservation>();
  private state = new Map<string, unknown>();
  private versions = new Map<string, number>();
  private tracker?: StateFootprintTracker;
  private eventBus?: RuntimeEventBus;

  constructor(companyId: string, tracker?: StateFootprintTracker, eventBus?: RuntimeEventBus) {
    this.companyId = companyId;
    this.tracker = tracker;
    this.eventBus = eventBus;
  }

  public setEventBus(eventBus: RuntimeEventBus): void {
    this.eventBus = eventBus;
  }

  private emitCapacityUpdate(
    resource: Resource,
    operationType: "register" | "reserve" | "commit" | "release" | "update",
    amount?: number,
    operationId?: string
  ): void {
    if (!this.eventBus) return;
    const delta = Math.abs(resource.totalCapacity - (resource.availableCapacity + resource.reservedCapacity));
    const invariantVerified = delta < 1e-9;
    this.eventBus.emitCapacityUpdate({
      companyId: this.companyId,
      resourceId: resource.id,
      resourceName: resource.name,
      unit: resource.unit,
      totalCapacity: resource.totalCapacity,
      availableCapacity: resource.availableCapacity,
      reservedCapacity: resource.reservedCapacity,
      operationType,
      amount,
      operationId,
      timestamp: resource.updatedAt,
      invariantVerified,
      maxDelta: delta,
    });
  }

  // ── 1. Resource Stock Management ──

  public registerResource(
    resource: Omit<Resource, "companyId" | "reservedCapacity" | "updatedAt"> & {
      companyId?: string;
      reservedCapacity?: number;
      updatedAt?: string;
    }
  ): Resource {
    if (this.resources.has(resource.id)) {
      throw new Error(`Resource "${resource.id}" is already registered.`);
    }

    const fullResource: Resource = {
      ...resource,
      companyId: this.companyId,
      reservedCapacity: resource.reservedCapacity ?? 0,
      updatedAt: resource.updatedAt ?? new Date().toISOString(),
    };

    // Strict invariant check on registration
    validateResourceConservation(fullResource, fullResource.id);

    this.resources.set(fullResource.id, { ...fullResource });

    if (this.tracker) {
      this.tracker.recordWrite("genesis", `resources/${fullResource.id}`, {
        before: null,
        after: { ...fullResource },
      });
    }

    this.emitCapacityUpdate(fullResource, "register");

    return { ...fullResource };
  }

  public getResource(id: string): Resource | undefined {
    const res = this.resources.get(id);
    return res ? { ...res } : undefined;
  }

  public listResources(): Resource[] {
    return Array.from(this.resources.values()).map((r) => ({ ...r }));
  }

  public updateResource(
    id: string,
    updates: Partial<Omit<Resource, "id" | "companyId">>
  ): Resource {
    const res = this.resources.get(id);
    if (!res) throw new Error(`Resource "${id}" not found.`);

    const updated: Resource = {
      ...res,
      ...updates,
      updatedAt: new Date().toISOString(),
    };

    validateResourceConservation(updated, id);
    this.resources.set(id, { ...updated });
    this.emitCapacityUpdate(updated, "update");

    return { ...updated };
  }

  // ── 2. Two-Phase Reservation Lifecycle ──

  public reserve(
    resourceId: string,
    amount: number,
    operationId: string,
    existingReservationId?: string
  ): ResourceReservation {
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
      throw new BOCValidationError(
        `Reservation amount must be a finite non-negative number: ${amount}`,
        {
          contractName: "ResourceReservation",
          validationErrors: [{ message: "Amount must be >= 0" }],
        }
      );
    }

    const resource = this.resources.get(resourceId);
    if (!resource) {
      throw new ResourceExhaustedError(
        `Requested resource "${resourceId}" does not exist.`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: 0,
        }
      );
    }

    // Check available capacity
    if (resource.availableCapacity < amount) {
      throw new ResourceExhaustedError(
        `Insufficient capacity on resource "${resource.name}". Available: ${resource.availableCapacity} ${resource.unit}, Requested: ${amount} ${resource.unit}`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: resource.availableCapacity,
          unit: resource.unit,
        }
      );
    }

    const before = { ...resource };

    // Dynamic capacity lock
    resource.availableCapacity -= amount;
    resource.reservedCapacity += amount;
    if (Math.abs(resource.reservedCapacity) < CONSERVATION_EPSILON) resource.reservedCapacity = 0;
    if (Math.abs(resource.availableCapacity) < CONSERVATION_EPSILON) resource.availableCapacity = 0;
    resource.updatedAt = new Date().toISOString();

    // Verify invariants
    validateResourceConservation(resource, resourceId);
    validateSettlementIntegrity({
      operationType: "reserve",
      amount,
      before,
      after: resource,
      resourceId,
    });

    const reservation: ResourceReservation = {
      id: existingReservationId || randomUUID(),
      resourceId,
      operationId,
      amount,
      status: "locked",
      createdAt: new Date().toISOString(),
    };

    this.reservations.set(reservation.id, reservation);

    if (this.tracker) {
      this.tracker.recordWrite(operationId, `resources/${resourceId}`, {
        before,
        after: { ...resource },
      });
      this.tracker.recordWrite(operationId, `reservations/${reservation.id}`, {
        before: null,
        after: { ...reservation },
      });
    }

    this.emitCapacityUpdate(resource, "reserve", amount, operationId);

    return { ...reservation };
  }

  public commitReservation(reservationId: string): void {
    const reservation = this.reservations.get(reservationId);
    if (!reservation) {
      throw new Error(`Reservation "${reservationId}" not found.`);
    }

    if (reservation.status !== "locked") {
      throw new Error(
        `Cannot commit reservation in status "${reservation.status}". Expected "locked".`
      );
    }

    const resource = this.resources.get(reservation.resourceId);
    if (!resource) {
      throw new Error(`Resource "${reservation.resourceId}" not found.`);
    }

    const before = { ...resource };

    // Permanent capacity deduction
    resource.totalCapacity -= reservation.amount;
    resource.reservedCapacity -= reservation.amount;
    if (Math.abs(resource.reservedCapacity) < CONSERVATION_EPSILON) resource.reservedCapacity = 0;
    if (Math.abs(resource.availableCapacity) < CONSERVATION_EPSILON) resource.availableCapacity = 0;
    if (Math.abs(resource.totalCapacity) < CONSERVATION_EPSILON) resource.totalCapacity = 0;
    resource.updatedAt = new Date().toISOString();
    reservation.status = "committed";
    reservation.committedAt = new Date().toISOString();

    validateResourceConservation(resource, resource.id);
    validateSettlementIntegrity({
      operationType: "commit",
      amount: reservation.amount,
      before,
      after: resource,
      resourceId: resource.id,
    });

    this.emitCapacityUpdate(resource, "commit", reservation.amount, reservation.operationId);
  }

  public releaseReservation(reservationId: string): void {
    const reservation = this.reservations.get(reservationId);
    if (!reservation) {
      throw new Error(`Reservation "${reservationId}" not found.`);
    }

    if (reservation.status !== "locked") {
      throw new Error(
        `Cannot release reservation in status "${reservation.status}". Expected "locked".`
      );
    }

    const resource = this.resources.get(reservation.resourceId);
    if (!resource) {
      throw new Error(`Resource "${reservation.resourceId}" not found.`);
    }

    const before = { ...resource };

    // Restore locked capacity to available
    resource.availableCapacity += reservation.amount;
    resource.reservedCapacity -= reservation.amount;
    if (Math.abs(resource.reservedCapacity) < CONSERVATION_EPSILON) resource.reservedCapacity = 0;
    if (Math.abs(resource.availableCapacity) < CONSERVATION_EPSILON) resource.availableCapacity = 0;
    resource.updatedAt = new Date().toISOString();
    reservation.status = "released";
    reservation.releasedAt = new Date().toISOString();

    validateResourceConservation(resource, resource.id);
    validateSettlementIntegrity({
      operationType: "release",
      amount: reservation.amount,
      before,
      after: resource,
      resourceId: resource.id,
    });

    this.emitCapacityUpdate(resource, "release", reservation.amount, reservation.operationId);
  }

  public getReservation(reservationId: string): ResourceReservation | undefined {
    const res = this.reservations.get(reservationId);
    return res ? { ...res } : undefined;
  }

  public listReservations(filter?: {
    resourceId?: string;
    operationId?: string;
    status?: ResourceReservation["status"];
  }): ResourceReservation[] {
    let list = Array.from(this.reservations.values());
    if (filter?.resourceId) list = list.filter((r) => r.resourceId === filter.resourceId);
    if (filter?.operationId) list = list.filter((r) => r.operationId === filter.operationId);
    if (filter?.status) list = list.filter((r) => r.status === filter.status);
    return list.map((r) => ({ ...r }));
  }

  // ── 3. Continuous Invariant Enforcement ──

  public checkInvariants(): void {
    for (const resource of this.resources.values()) {
      validateResourceConservation(resource, resource.id);
    }
  }

  // ── 4. Key-Value State & Versioning ──

  public getState<T = unknown>(key: string): T | undefined {
    const val = this.state.get(key);
    return val !== undefined ? structuredClone(val as T) : undefined;
  }

  public getStateVersion(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  public setState<T = unknown>(
    key: string,
    value: T,
    operationId?: string
  ): void {
    const before = this.getState(key) ?? null;
    const nextVer = (this.versions.get(key) ?? 0) + 1;

    this.state.set(key, structuredClone(value));
    this.versions.set(key, nextVer);

    if (this.tracker && operationId) {
      this.tracker.recordWrite(operationId, key, {
        before,
        after: structuredClone(value),
      });
    }
  }

  public deleteState(key: string, operationId?: string): void {
    if (!this.state.has(key)) return;
    const before = this.getState(key);
    const nextVer = (this.versions.get(key) ?? 0) + 1;

    this.state.delete(key);
    this.versions.set(key, nextVer);

    if (this.tracker && operationId) {
      this.tracker.recordWrite(operationId, key, { before, after: null });
    }
  }

  // ── 5. Snapshotting & OCC Recovery ──

  public createSnapshot(): WorldModelSnapshot {
    const resourcesObj: Record<string, Resource> = {};
    for (const [k, v] of this.resources.entries()) resourcesObj[k] = { ...v };

    const reservationsObj: Record<string, ResourceReservation> = {};
    for (const [k, v] of this.reservations.entries()) reservationsObj[k] = { ...v };

    const stateObj: Record<string, unknown> = {};
    for (const [k, v] of this.state.entries()) stateObj[k] = structuredClone(v);

    const versionsObj: Record<string, number> = {};
    for (const [k, v] of this.versions.entries()) versionsObj[k] = v;

    return {
      snapshotId: randomUUID(),
      companyId: this.companyId,
      timestamp: new Date().toISOString(),
      resources: resourcesObj,
      reservations: reservationsObj,
      state: stateObj,
      versions: versionsObj,
    };
  }

  public restoreSnapshot(snapshot: WorldModelSnapshot): void {
    this.resources.clear();
    for (const [k, v] of Object.entries(snapshot.resources)) {
      this.resources.set(k, { ...v });
    }

    this.reservations.clear();
    for (const [k, v] of Object.entries(snapshot.reservations)) {
      this.reservations.set(k, { ...v });
    }

    this.state.clear();
    for (const [k, v] of Object.entries(snapshot.state)) {
      this.state.set(k, structuredClone(v));
    }

    this.versions.clear();
    for (const [k, v] of Object.entries(snapshot.versions)) {
      this.versions.set(k, v);
    }

    // Verify all invariants hold in restored state
    this.checkInvariants();
  }

  /**
   * Resets all internal maps to empty (used primarily for clean rehydration replay).
   */
  public clear(): void {
    this.resources.clear();
    this.reservations.clear();
    this.state.clear();
    this.versions.clear();
  }

  public async executeTransaction<T>(
    operationId: string,
    action: (wm: WorldModel) => Promise<T>
  ): Promise<T> {
    const snapshot = this.createSnapshot();
    if (this.tracker) this.tracker.beginOperation(operationId);

    try {
      const result = await action(this);
      this.checkInvariants();

      if (this.tracker) {
        const footprint = this.tracker.completeOperation(operationId);
        const occ = this.tracker.validateOCC(footprint, (k) => this.getStateVersion(k));
        if (!occ.isValid) {
          throw new Error(`OCC collision detected on stale keys: [${occ.staleKeys.join(", ")}]`);
        }
      }

      return result;
    } catch (err) {
      this.restoreSnapshot(snapshot);
      if (this.tracker) this.tracker.abortOperation(operationId);
      throw err;
    }
  }
}
