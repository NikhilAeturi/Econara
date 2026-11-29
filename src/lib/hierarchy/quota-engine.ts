import { randomUUID } from "node:crypto";
import {
  HierarchyScope,
  ScopedResourceAllocation,
  AllocateQuotaParams,
  ReclaimQuotaParams,
  ReserveScopedCapacityParams,
  ReleaseScopedCapacityParams,
} from "./types";
import {
  validateResourceConservation,
  CONSERVATION_EPSILON,
  ResourceCapacities,
} from "../runtime/invariants";
import {
  ResourceExhaustedError,
  InvariantViolationError,
} from "../kernel/errors";
import { HierarchyNotFoundError, HierarchyValidationError } from "./errors";
import { buildStatePath } from "./state-paths";
import { WorldModel } from "../runtime/world-model";

interface InternalReservation {
  id: string;
  scopePath: string;
  resourceId: string;
  amount: number;
  operationId: string;
  createdAt: string;
}

export class HierarchyQuotaEngine {
  private allocations = new Map<string, ScopedResourceAllocation>();
  private reservations = new Map<string, InternalReservation>();

  constructor(
    private readonly companyId: string,
    private readonly worldModel?: WorldModel
  ) {}

  /**
   * Helper to compute unique allocation storage key.
   */
  private makeAllocationKey(scope: HierarchyScope, resourceId: string): string {
    const scopePath = buildStatePath(scope);
    return `${scopePath}:${resourceId}`;
  }

  public clear(): void {
    this.allocations.clear();
    this.reservations.clear();
  }

  /**
   * Registers or seeds a company root resource pool in the quota engine.
   */
  public registerCompanyResource(
    resourceId: string,
    name: string,
    unit: string,
    totalCapacity: number
  ): ScopedResourceAllocation {
    if (typeof totalCapacity !== "number" || !Number.isFinite(totalCapacity)) {
      throw new InvariantViolationError(
        `Resource capacity must be a finite number. Received: ${totalCapacity}`,
        {
          invariantName: "ResourceFiniteness",
          expected: "finite number",
          actual: totalCapacity,
          resourceId,
        }
      );
    }
    if (totalCapacity < 0) {
      throw new InvariantViolationError(
        `Resource capacity must be non-negative. Received: ${totalCapacity}`,
        {
          invariantName: "NonNegativeCapacity",
          expected: ">= 0",
          actual: totalCapacity,
          resourceId,
        }
      );
    }

    const companyScope: HierarchyScope = {
      level: "company",
      companyId: this.companyId,
    };
    const key = this.makeAllocationKey(companyScope, resourceId);

    const now = new Date().toISOString();
    const allocation: ScopedResourceAllocation = {
      allocationId: `alloc-root-${resourceId}`,
      resourceId,
      resourceName: name,
      unit,
      scope: companyScope,
      parentScope: companyScope,
      totalCapacity,
      availableCapacity: totalCapacity,
      reservedCapacity: 0,
      allocatedCapacity: totalCapacity,
      allocatedToChildren: 0,
      allocatedAt: now,
      updatedAt: now,
    };

    validateResourceConservation(allocation, resourceId);
    this.allocations.set(key, allocation);
    return allocation;
  }

  /**
   * Retrieves a scoped resource allocation, falling back to WorldModel if company root.
   */
  public getScopedResource(
    scope: HierarchyScope,
    resourceId: string
  ): ScopedResourceAllocation | undefined {
    const key = this.makeAllocationKey(scope, resourceId);
    let allocation = this.allocations.get(key);

    if (scope.level === "company" && this.worldModel) {
      const resource = this.worldModel.getResource(resourceId);
      if (resource) {
        allocation ??= this.registerCompanyResource(resource.id, resource.name, resource.unit, resource.totalCapacity);
        allocation.totalCapacity = resource.totalCapacity;
        allocation.allocatedCapacity = resource.totalCapacity;
        allocation.availableCapacity = resource.availableCapacity;
        allocation.reservedCapacity = resource.reservedCapacity;
      }
    }

    return allocation;
  }

  /**
   * Lists all scoped resource allocations for a container.
   */
  public listScopedResources(scope: HierarchyScope): ScopedResourceAllocation[] {
    const scopePath = buildStatePath(scope);
    const result: ScopedResourceAllocation[] = [];
    for (const [key, alloc] of this.allocations.entries()) {
      if (key.startsWith(`${scopePath}:`)) {
        result.push(alloc);
      }
    }
    return result;
  }

  /**
   * Carve out capacity from parent container to child container (Company -> Workspace or Workspace -> Project).
   * Strictly enforces mathematical conservation laws (|C_tot - (C_avail + C_res)| <= 10^-9).
   */
  public allocateQuota(params: AllocateQuotaParams): ScopedResourceAllocation {
    const { parentScope, targetScope, resourceId, amount } = params;

    // 1. Validate inputs
    if (typeof amount !== "number" || !Number.isFinite(amount)) {
      throw new InvariantViolationError(
        `Allocation amount must be a finite number. Received: ${amount}`,
        {
          invariantName: "ResourceFiniteness",
          expected: "finite number",
          actual: amount,
          resourceId,
        }
      );
    }
    if (amount <= 0) {
      throw new InvariantViolationError(
        `Allocation amount must be strictly positive. Received: ${amount}`,
        {
          invariantName: "PositiveAllocationAmount",
          expected: "> 0",
          actual: amount,
          resourceId,
        }
      );
    }

    // 2. Validate hierarchy relationship
    if (parentScope.level !== "company" && parentScope.level !== "workspace") {
      throw new HierarchyValidationError(
        `Invalid parent scope level '${parentScope.level}': projects cannot allocate resource quota to other containers`,
        { parentScope, targetScope }
      );
    }
    if (parentScope.level === "company" && targetScope.level !== "workspace") {
      throw new HierarchyValidationError(
        "Company can only allocate resource quota directly to a Workspace",
        { parentScope, targetScope }
      );
    }
    if (parentScope.level === "workspace" && targetScope.level !== "project") {
      throw new HierarchyValidationError(
        "Workspace can only allocate resource quota directly to a Project",
        { parentScope, targetScope }
      );
    }
    if (parentScope.level === "workspace" && targetScope.workspaceId !== parentScope.workspaceId) {
      throw new HierarchyValidationError(
        "Target project does not belong to parent workspace",
        { parentScope, targetScope }
      );
    }

    // 3. Locate parent resource allocation
    let parentAlloc = this.getScopedResource(parentScope, resourceId);
    if (!parentAlloc) {
      throw new HierarchyNotFoundError("Parent resource allocation", `${buildStatePath(parentScope)}:${resourceId}`);
    }

    // 4. Check available capacity in parent
    const effectiveEpsilon = Math.max(CONSERVATION_EPSILON, (parentAlloc.totalCapacity || 1) * Number.EPSILON * 4);
    if (parentAlloc.availableCapacity <= 0 || amount > parentAlloc.availableCapacity + effectiveEpsilon) {
      throw new ResourceExhaustedError(
        `Insufficient available capacity in parent scope (${buildStatePath(parentScope)}). Requested: ${amount}, Available: ${parentAlloc.availableCapacity}`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: parentAlloc.availableCapacity,
          unit: parentAlloc.unit,
        }
      );
    }

    // Clamp floating point drift if exact allocation
    const safeAmount = amount > parentAlloc.availableCapacity ? parentAlloc.availableCapacity : amount;
    if (safeAmount <= 0) {
      throw new ResourceExhaustedError(
        `Allocation safe amount computed to <= 0 (${safeAmount}) after clamping against available capacity (${parentAlloc.availableCapacity})`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: parentAlloc.availableCapacity,
          unit: parentAlloc.unit,
        }
      );
    }

    // 5. Mutate parent allocation: carve out available into reserved/children
    parentAlloc.availableCapacity -= safeAmount;
    parentAlloc.reservedCapacity += safeAmount;
    parentAlloc.allocatedToChildren += safeAmount;
    parentAlloc.updatedAt = new Date().toISOString();
    validateResourceConservation(parentAlloc, resourceId);

    // If parent is company and worldModel is present, also synchronize with WorldModel
    if (parentScope.level === "company" && this.worldModel) {
      const wmRes = this.worldModel.getResource(resourceId);
      if (wmRes && wmRes.availableCapacity >= safeAmount) {
        this.worldModel.updateResource(resourceId, {
          availableCapacity: wmRes.availableCapacity - safeAmount,
          reservedCapacity: wmRes.reservedCapacity + safeAmount,
        });
      }
    }

    // 6. Mutate or create target child allocation
    const targetKey = this.makeAllocationKey(targetScope, resourceId);
    let childAlloc = this.allocations.get(targetKey);
    const now = new Date().toISOString();

    if (!childAlloc) {
      childAlloc = {
        allocationId: `alloc-${Math.random().toString(36).slice(2, 9)}`,
        resourceId,
        resourceName: parentAlloc.resourceName,
        unit: parentAlloc.unit,
        scope: targetScope,
        parentScope,
        totalCapacity: safeAmount,
        availableCapacity: safeAmount,
        reservedCapacity: 0,
        allocatedCapacity: safeAmount,
        allocatedToChildren: 0,
        allocatedAt: now,
        updatedAt: now,
      };
    } else {
      childAlloc.totalCapacity += safeAmount;
      childAlloc.availableCapacity += safeAmount;
      childAlloc.allocatedCapacity += safeAmount;
      childAlloc.updatedAt = now;
    }

    validateResourceConservation(childAlloc, resourceId);
    this.allocations.set(targetKey, childAlloc);

    return childAlloc;
  }

  /**
   * Reclaims unused available capacity from child scope back to parent scope.
   */
  public reclaimQuota(params: ReclaimQuotaParams): void {
    const { parentScope, targetScope, resourceId, amount } = params;

    if (typeof amount !== "number" || !Number.isFinite(amount)) {
      throw new InvariantViolationError(
        `Reclaim amount must be a finite number. Received: ${amount}`,
        {
          invariantName: "ResourceFiniteness",
          expected: "finite number",
          actual: amount,
          resourceId,
        }
      );
    }
    if (amount <= 0) {
      throw new InvariantViolationError(
        `Reclaim amount must be strictly positive. Received: ${amount}`,
        {
          invariantName: "PositiveReclaimAmount",
          expected: "> 0",
          actual: amount,
          resourceId,
        }
      );
    }

    // Validate hierarchy relationship for reclaim
    if (parentScope.level === "company") {
      if (targetScope.level !== "workspace") {
        throw new HierarchyValidationError(
          "Company can only reclaim resource quota directly from a Workspace",
          { parentScope, targetScope }
        );
      }
    } else if (parentScope.level === "workspace") {
      if (targetScope.level !== "project") {
        throw new HierarchyValidationError(
          "Workspace can only reclaim resource quota directly from a Project",
          { parentScope, targetScope }
        );
      }
      if (targetScope.workspaceId !== parentScope.workspaceId) {
        throw new HierarchyValidationError(
          "Target project does not belong to parent workspace",
          { parentScope, targetScope }
        );
      }
    } else {
      throw new HierarchyValidationError(
        `Invalid parent scope level '${parentScope.level}' for reclaim: projects cannot reclaim quota`,
        { parentScope, targetScope }
      );
    }

    const childAlloc = this.getScopedResource(targetScope, resourceId);
    if (!childAlloc) {
      throw new HierarchyNotFoundError("Child resource allocation", `${buildStatePath(targetScope)}:${resourceId}`);
    }

    const parentAlloc = this.getScopedResource(parentScope, resourceId);
    if (!parentAlloc) {
      throw new HierarchyNotFoundError("Parent resource allocation", `${buildStatePath(parentScope)}:${resourceId}`);
    }

    // Verify child has enough AVAILABLE capacity (cannot reclaim active reservations)
    if (childAlloc.availableCapacity <= 0) {
      throw new ResourceExhaustedError(
        `Cannot reclaim capacity: child available capacity is 0 (${buildStatePath(targetScope)}). Requested: ${amount}`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: childAlloc.availableCapacity,
          unit: childAlloc.unit,
        }
      );
    }
    const effectiveEpsilon = Math.max(CONSERVATION_EPSILON, (childAlloc.totalCapacity || 1) * Number.EPSILON * 4);
    if (amount > childAlloc.availableCapacity + effectiveEpsilon) {
      throw new ResourceExhaustedError(
        `Cannot reclaim capacity: requested amount (${amount}) exceeds child available capacity (${childAlloc.availableCapacity}). Capacity may be locked in reservations.`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: childAlloc.availableCapacity,
          unit: childAlloc.unit,
        }
      );
    }

    const safeAmount = amount > childAlloc.availableCapacity ? childAlloc.availableCapacity : amount;
    if (safeAmount <= 0) {
      throw new ResourceExhaustedError(
        `Reclaim safe amount computed to <= 0 (${safeAmount}) after clamping against child available capacity (${childAlloc.availableCapacity})`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: childAlloc.availableCapacity,
          unit: childAlloc.unit,
        }
      );
    }

    // Mutate child
    childAlloc.availableCapacity -= safeAmount;
    childAlloc.totalCapacity -= safeAmount;
    childAlloc.updatedAt = new Date().toISOString();
    validateResourceConservation(childAlloc, resourceId);

    // Mutate parent
    parentAlloc.reservedCapacity -= safeAmount;
    parentAlloc.availableCapacity += safeAmount;
    parentAlloc.allocatedToChildren -= safeAmount;
    parentAlloc.updatedAt = new Date().toISOString();
    validateResourceConservation(parentAlloc, resourceId);

    // If parent is company and worldModel is present, synchronize with WorldModel
    if (parentScope.level === "company" && this.worldModel) {
      const wmRes = this.worldModel.getResource(resourceId);
      if (wmRes) {
        this.worldModel.updateResource(resourceId, {
          reservedCapacity: wmRes.reservedCapacity - safeAmount,
          availableCapacity: wmRes.availableCapacity + safeAmount,
        });
      }
    }
  }

  /**
   * Reserves capacity within a container scope (e.g. for an in-flight operation).
   */
  public reserveScopedCapacity(
    params: ReserveScopedCapacityParams
  ): { reservationId: string; amount: number } {
    const { scope, resourceId, amount, operationId } = params;

    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      throw new InvariantViolationError(
        `Reservation amount must be positive finite number. Received: ${amount}`,
        {
          invariantName: "PositiveReservationAmount",
          expected: "> 0",
          actual: amount,
          resourceId,
        }
      );
    }

    const alloc = this.getScopedResource(scope, resourceId);
    if (!alloc) {
      throw new HierarchyNotFoundError("Resource allocation", `${buildStatePath(scope)}:${resourceId}`);
    }

    const effectiveEpsilon = Math.max(CONSERVATION_EPSILON, (alloc.totalCapacity || 1) * Number.EPSILON * 4);
    if (alloc.availableCapacity <= 0 || amount > alloc.availableCapacity + effectiveEpsilon) {
      throw new ResourceExhaustedError(
        `Insufficient available capacity in scope (${buildStatePath(scope)}). Requested: ${amount}, Available: ${alloc.availableCapacity}`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: alloc.availableCapacity,
          unit: alloc.unit,
        }
      );
    }

    const safeAmount = amount > alloc.availableCapacity ? alloc.availableCapacity : amount;
    if (safeAmount <= 0) {
      throw new ResourceExhaustedError(
        `Reservation safe amount computed to <= 0 (${safeAmount}) after clamping against available capacity (${alloc.availableCapacity})`,
        {
          resourceId,
          requestedAmount: amount,
          availableCapacity: alloc.availableCapacity,
          unit: alloc.unit,
        }
      );
    }
    const reservationId = params.reservationId ?? randomUUID();
    if (this.reservations.has(reservationId)) {
      throw new HierarchyValidationError("This reservation already exists.");
    }
    this.storeCapacity({
      ...alloc, availableCapacity: alloc.availableCapacity - safeAmount,
      reservedCapacity: alloc.reservedCapacity + safeAmount, updatedAt: new Date().toISOString(),
    });
    this.reservations.set(reservationId, {
      id: reservationId,
      scopePath: buildStatePath(scope),
      resourceId,
      amount: safeAmount,
      operationId,
      createdAt: new Date().toISOString(),
    });

    return { reservationId, amount: safeAmount };
  }

  /**
   * Releases an active scoped capacity reservation back to available capacity.
   */
  public releaseScopedCapacity(params: ReleaseScopedCapacityParams): void {
    const { scope, resourceId, reservationId, amount } = params;

    const reservation = this.reservations.get(reservationId);
    if (!reservation) {
      throw new HierarchyNotFoundError("Reservation", reservationId);
    }

    const scopePath = buildStatePath(scope);
    if (reservation.scopePath !== scopePath) {
      throw new HierarchyValidationError(
        `Reservation '${reservationId}' belongs to scope '${reservation.scopePath}', not requested scope '${scopePath}'`,
        { reservationId, scopePath, reservationScope: reservation.scopePath }
      );
    }
    if (reservation.resourceId !== resourceId) {
      throw new HierarchyValidationError(
        `Reservation '${reservationId}' belongs to resource '${reservation.resourceId}', not requested resource '${resourceId}'`,
        { reservationId, resourceId, reservationResource: reservation.resourceId }
      );
    }
    if (amount !== undefined && (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0)) {
      throw new InvariantViolationError(
        `Release amount must be a positive finite number. Received: ${amount}`,
        {
          invariantName: "PositiveReleaseAmount",
          expected: "> 0",
          actual: amount,
          resourceId,
        }
      );
    }

    const alloc = this.getScopedResource(scope, resourceId);
    if (!alloc) {
      throw new HierarchyNotFoundError("Resource allocation", `${buildStatePath(scope)}:${resourceId}`);
    }

    const releaseAmount = amount ?? reservation.amount;
    if (releaseAmount > reservation.amount + CONSERVATION_EPSILON) {
      throw new InvariantViolationError(
        `Cannot release more capacity than reservation amount. Reservation: ${reservation.amount}, Requested: ${releaseAmount}`,
        {
          invariantName: "ReleaseBoundedByReservation",
          expected: `<= ${reservation.amount}`,
          actual: releaseAmount,
          resourceId,
        }
      );
    }
    if (releaseAmount > alloc.reservedCapacity + CONSERVATION_EPSILON) {
      throw new InvariantViolationError(
        `Cannot release more capacity than currently reserved. Reserved: ${alloc.reservedCapacity}, Requested: ${releaseAmount}`,
        {
          invariantName: "ReleaseBoundedByReserved",
          expected: `<= ${alloc.reservedCapacity}`,
          actual: releaseAmount,
          resourceId,
        }
      );
    }

    const safeAmount = Math.min(
      releaseAmount > alloc.reservedCapacity ? alloc.reservedCapacity : releaseAmount,
      releaseAmount > reservation.amount ? reservation.amount : releaseAmount
    );
    this.storeCapacity({
      ...alloc, reservedCapacity: alloc.reservedCapacity - safeAmount,
      availableCapacity: alloc.availableCapacity + safeAmount, updatedAt: new Date().toISOString(),
    });

    if (safeAmount >= reservation.amount - CONSERVATION_EPSILON) {
      this.reservations.delete(reservationId);
    } else {
      reservation.amount -= safeAmount;
    }
  }

  private storeCapacity(allocation: ScopedResourceAllocation): void {
    validateResourceConservation(allocation, allocation.resourceId);
    this.allocations.set(this.makeAllocationKey(allocation.scope, allocation.resourceId), allocation);
    if (allocation.scope.level === "company" && this.worldModel?.getResource(allocation.resourceId)) {
      const { totalCapacity, availableCapacity, reservedCapacity } = allocation;
      this.worldModel.updateResource(allocation.resourceId, { totalCapacity, availableCapacity, reservedCapacity });
    }
  }

  /**
   * Applies the complete consumption or same-company transfer of a scoped hold.
   * Stage the affected branch balances together before publishing any change.
   */
  public fulfillScopedCapacity(params: {
    scope: HierarchyScope;
    resourceId: string;
    reservationId: string;
    destination?: HierarchyScope;
    timestamp: string;
  }): void {
    const { scope, destination, resourceId, reservationId, timestamp } = params;
    const reservation = this.reservations.get(reservationId);
    if (!reservation || reservation.resourceId !== resourceId || reservation.scopePath !== buildStatePath(scope)) {
      throw new HierarchyNotFoundError("Reservation", reservationId);
    }
    if (scope.companyId !== this.companyId || (destination && destination.companyId !== this.companyId)) {
      throw new HierarchyValidationError("Resource movements must stay within one company.");
    }
    const root: HierarchyScope = { level: "company", companyId: this.companyId };
    const lineage = (at: HierarchyScope) => at.level === "company" ? [root] : [
      root,
      { ...root, level: "workspace", workspaceId: at.workspaceId } as HierarchyScope,
      ...(at.level === "project" ? [at] : []),
    ];
    const sourcePath = lineage(scope);
    const destinationPath = destination ? lineage(destination) : [];
    const commonIndex = sourcePath.findLastIndex((at, index) =>
      destinationPath[index] && buildStatePath(at) === buildStatePath(destinationPath[index])
    );
    if (destination && buildStatePath(destination) === reservation.scopePath) {
      throw new HierarchyValidationError("Choose a different destination scope.");
    }
    const amount = reservation.amount;
    const staged = new Map<string, ScopedResourceAllocation>();
    const balance = (at: HierarchyScope, parent?: HierarchyScope) => {
      const path = this.makeAllocationKey(at, resourceId);
      const stagedValue = staged.get(path);
      if (stagedValue) return stagedValue;
      const existing = this.getScopedResource(at, resourceId);
      const rootResource = this.getScopedResource(root, resourceId);
      if (!existing && (!parent || !rootResource)) throw new HierarchyNotFoundError("Resource allocation", path);
      const allocation: ScopedResourceAllocation = existing ? { ...existing } : {
        allocationId: `alloc-${reservationId}-${at.level}`,
        resourceId, resourceName: rootResource!.resourceName, unit: rootResource!.unit,
        scope: at, parentScope: parent!, allocatedAt: timestamp, updatedAt: timestamp,
        totalCapacity: 0, availableCapacity: 0, reservedCapacity: 0, allocatedCapacity: 0, allocatedToChildren: 0,
      };
      staged.set(path, allocation);
      return allocation;
    };

    for (let index = sourcePath.length - 1; index >= Math.max(0, commonIndex); index--) {
      const allocation = balance(sourcePath[index]);
      allocation.reservedCapacity -= amount;
      if (index !== sourcePath.length - 1) allocation.allocatedToChildren -= amount;
      if (index === commonIndex) allocation.availableCapacity += amount;
      else allocation.totalCapacity -= amount;
    }

    if (destination && commonIndex < destinationPath.length - 1) {
      const ancestor = balance(destinationPath[commonIndex]);
      ancestor.availableCapacity -= amount;
      ancestor.reservedCapacity += amount;
      ancestor.allocatedToChildren += amount;
      for (let index = commonIndex + 1; index < destinationPath.length; index++) {
        const allocation = balance(destinationPath[index], destinationPath[index - 1]);
        allocation.totalCapacity += amount;
        allocation.allocatedCapacity += amount;
        if (index === destinationPath.length - 1) allocation.availableCapacity += amount;
        else {
          allocation.reservedCapacity += amount;
          allocation.allocatedToChildren += amount;
        }
      }
    }

    for (const allocation of staged.values()) {
      allocation.updatedAt = timestamp;
      for (const key of ["totalCapacity", "availableCapacity", "reservedCapacity", "allocatedToChildren"] as const) {
        if (Math.abs(allocation[key]) < CONSERVATION_EPSILON) allocation[key] = 0;
      }
      validateResourceConservation(allocation, resourceId);
      if (allocation.allocatedToChildren < 0 || allocation.allocatedToChildren > allocation.reservedCapacity + CONSERVATION_EPSILON) {
        throw new HierarchyValidationError("Resource movement would invalidate an existing allocation.");
      }
    }
    for (const allocation of staged.values()) this.storeCapacity(allocation);
    this.reservations.delete(reservationId);
  }

  /**
   * Verifies mathematical conservation across all registered allocations in the hierarchy.
   */
  public verifyHierarchyConservation(resourceId?: string): boolean {
    for (const alloc of this.allocations.values()) {
      if (!resourceId || alloc.resourceId === resourceId) {
        validateResourceConservation(alloc, alloc.resourceId);
      }
    }
    return true;
  }
}
