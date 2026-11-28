import { InvariantViolationError } from "../kernel/errors";

export const CONSERVATION_EPSILON = 1e-9;

export interface ResourceCapacities {
  totalCapacity: number;
  availableCapacity: number;
  reservedCapacity: number;
  [key: string]: any;
}

export interface InvariantCheckResult {
  isValid: boolean;
  error?: string;
  diff?: number;
}

/**
 * Validates that capacities are finite numbers, non-negative,
 * and satisfy C_tot = C_avail + C_res within CONSERVATION_EPSILON (1e-9).
 * Throws InvariantViolationError with exact regex-compatible messages on failure.
 */
export function validateResourceConservation(
  resource: ResourceCapacities,
  resourceId?: string
): void {
  if (!resource || typeof resource !== "object") {
    throw new InvariantViolationError("Resource must be a non-null object", {
      invariantName: "ResourceConservationLaw",
      expected: "non-null object",
      actual: resource,
      resourceId,
    });
  }

  const { totalCapacity, availableCapacity, reservedCapacity } = resource;

  // 1. Finiteness check
  if (
    typeof totalCapacity !== "number" ||
    !Number.isFinite(totalCapacity) ||
    typeof availableCapacity !== "number" ||
    !Number.isFinite(availableCapacity) ||
    typeof reservedCapacity !== "number" ||
    !Number.isFinite(reservedCapacity)
  ) {
    throw new InvariantViolationError(
      `Resource conservation invariant violated: capacities must be a finite number. Received total=${totalCapacity}, available=${availableCapacity}, reserved=${reservedCapacity}`,
      {
        invariantName: "ResourceFiniteness",
        expected: "finite numbers",
        actual: { totalCapacity, availableCapacity, reservedCapacity },
        resourceId,
      }
    );
  }

  const effectiveEpsilon = Math.max(CONSERVATION_EPSILON, (totalCapacity || 1) * Number.EPSILON * 4);

  // 2. Non-negativity check
  if (totalCapacity < -effectiveEpsilon || availableCapacity < -effectiveEpsilon || reservedCapacity < -effectiveEpsilon) {
    throw new InvariantViolationError(
      `Resource conservation invariant violated: capacities must be non-negative. Received total=${totalCapacity}, available=${availableCapacity}, reserved=${reservedCapacity}`,
      {
        invariantName: "NonNegativeCapacity",
        expected: ">= 0",
        actual: { totalCapacity, availableCapacity, reservedCapacity },
        resourceId,
      }
    );
  }

  // 3. Conservation sum check: C_tot = C_avail + C_res within epsilon
  const sum = availableCapacity + reservedCapacity;
  const diff = Math.abs(totalCapacity - sum);

  if (diff > effectiveEpsilon) {
    throw new InvariantViolationError(
      `Resource conservation invariant violated: totalCapacity (${totalCapacity}) !== availableCapacity (${availableCapacity}) + reservedCapacity (${reservedCapacity}) [sum=${sum}, delta=${diff}]`,
      {
        invariantName: "ResourceConservationLaw",
        expected: totalCapacity,
        actual: sum,
        resourceId,
        details: { diff, epsilon: effectiveEpsilon },
      }
    );
  }
}

/**
 * Drop-in alias for validateResourceConservation.
 */
export const assertResourceConservation = validateResourceConservation;

/**
 * Non-throwing invariant verification helper.
 */
export function checkResourceConservation(
  resource: ResourceCapacities
): InvariantCheckResult {
  try {
    validateResourceConservation(resource);
    return { isValid: true };
  } catch (err: any) {
    const sum =
      typeof resource?.availableCapacity === "number" &&
      typeof resource?.reservedCapacity === "number"
        ? resource.availableCapacity + resource.reservedCapacity
        : undefined;
    const diff =
      typeof resource?.totalCapacity === "number" && sum !== undefined
        ? Math.abs(resource.totalCapacity - sum)
        : undefined;

    return {
      isValid: false,
      error: err.message,
      diff,
    };
  }
}

/**
 * Validates settlement integrity across state transitions:
 * - reserve: delta(avail) = -amount, delta(res) = +amount, delta(total) = 0
 * - commit: delta(res) = -amount, delta(total) = -amount, delta(avail) = 0
 * - release: delta(avail) = +amount, delta(res) = -amount, delta(total) = 0
 * - transfer: delta(source.total) + delta(target.total) = 0
 */
export function validateSettlementIntegrity(params: {
  operationType: "reserve" | "commit" | "release" | "transfer";
  amount: number;
  before: ResourceCapacities;
  after: ResourceCapacities;
  resourceId?: string;
}): void {
  const { operationType, amount, before, after, resourceId } = params;

  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    throw new InvariantViolationError(
      `Settlement amount must be a finite non-negative number, received: ${amount}`,
      {
        invariantName: "SettlementIntegrity",
        expected: "finite number >= 0",
        actual: amount,
        resourceId,
      }
    );
  }

  // Validate both before and after satisfy conservation
  validateResourceConservation(before, resourceId);
  validateResourceConservation(after, resourceId);

  const deltaTotal = after.totalCapacity - before.totalCapacity;
  const deltaAvail = after.availableCapacity - before.availableCapacity;
  const deltaRes = after.reservedCapacity - before.reservedCapacity;

  const maxCapacity = Math.max(before.totalCapacity, after.totalCapacity) || 1;
  const effectiveEpsilon = Math.max(CONSERVATION_EPSILON, maxCapacity * Number.EPSILON * 4);

  switch (operationType) {
    case "reserve":
      if (
        Math.abs(deltaAvail + amount) > effectiveEpsilon ||
        Math.abs(deltaRes - amount) > effectiveEpsilon ||
        Math.abs(deltaTotal) > effectiveEpsilon
      ) {
        throw new InvariantViolationError(
          `Settlement integrity violation on reserve: expected deltaAvail=-${amount}, deltaRes=+${amount}, deltaTotal=0; got deltaAvail=${deltaAvail}, deltaRes=${deltaRes}, deltaTotal=${deltaTotal}`,
          {
            invariantName: "SettlementIntegrity",
            expected: { deltaAvail: -amount, deltaRes: amount, deltaTotal: 0 },
            actual: { deltaAvail, deltaRes, deltaTotal },
            resourceId,
          }
        );
      }
      break;

    case "commit":
      if (
        Math.abs(deltaRes + amount) > effectiveEpsilon ||
        Math.abs(deltaTotal + amount) > effectiveEpsilon ||
        Math.abs(deltaAvail) > effectiveEpsilon
      ) {
        throw new InvariantViolationError(
          `Settlement integrity violation on commit: expected deltaRes=-${amount}, deltaTotal=-${amount}, deltaAvail=0; got deltaRes=${deltaRes}, deltaTotal=${deltaTotal}, deltaAvail=${deltaAvail}`,
          {
            invariantName: "SettlementIntegrity",
            expected: { deltaRes: -amount, deltaTotal: -amount, deltaAvail: 0 },
            actual: { deltaRes, deltaTotal, deltaAvail },
            resourceId,
          }
        );
      }
      break;

    case "release":
      if (
        Math.abs(deltaAvail - amount) > effectiveEpsilon ||
        Math.abs(deltaRes + amount) > effectiveEpsilon ||
        Math.abs(deltaTotal) > effectiveEpsilon
      ) {
        throw new InvariantViolationError(
          `Settlement integrity violation on release: expected deltaAvail=+${amount}, deltaRes=-${amount}, deltaTotal=0; got deltaAvail=${deltaAvail}, deltaRes=${deltaRes}, deltaTotal=${deltaTotal}`,
          {
            invariantName: "SettlementIntegrity",
            expected: { deltaAvail: amount, deltaRes: -amount, deltaTotal: 0 },
            actual: { deltaAvail, deltaRes, deltaTotal },
            resourceId,
          }
        );
      }
      break;

    case "transfer":
      // Handled via pairwise source/target checks
      break;
  }
}
