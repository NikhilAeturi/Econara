/**
 * Strongly Typed Domain Error Hierarchy for Econara Platform
 * 
 * Foundational error taxonomy covering invariants, concurrency (footprint conflicts),
 * cryptographic tamper-evidence, state transitions, CapBAC authorization,
 * resource exhaustion, contract validation, and saga lifecycle.
 */

export interface EconaraErrorJSON {
  name: string;
  code: string;
  message: string;
  timestamp: string;
  details: Record<string, unknown>;
  stack?: string;
}

/**
 * Universal base class for all domain errors across Econara.
 */
export class EconaraDomainError extends Error {
  public readonly code: string;
  public readonly details: Record<string, unknown>;
  public readonly timestamp: string;

  constructor(
    message: string,
    code: string = "ERR_ECONARA_DOMAIN",
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
    this.timestamp = new Date().toISOString();

    // Preserve correct prototype chain across transpilation targets
    Object.setPrototypeOf(this, new.target.prototype);

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }

  public toJSON(): EconaraErrorJSON {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      timestamp: this.timestamp,
      details: this.details,
      stack: this.stack,
    };
  }
}

/**
 * Thrown when an internal system invariant or resource balance check fails.
 * e.g. Resource Conservation Law: C_tot = C_avail + C_res or capacity < 0.
 */
export class InvariantViolationError extends EconaraDomainError {
  public readonly invariantName: string;
  public readonly expected: unknown;
  public readonly actual: unknown;
  public readonly resourceId?: string;

  constructor(
    message: string,
    options: {
      invariantName: string;
      expected: unknown;
      actual: unknown;
      resourceId?: string;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_INVARIANT_VIOLATION", {
      invariantName: options.invariantName,
      expected: options.expected,
      actual: options.actual,
      resourceId: options.resourceId,
      ...options.details,
    });
    this.invariantName = options.invariantName;
    this.expected = options.expected;
    this.actual = options.actual;
    this.resourceId = options.resourceId;
  }
}

/**
 * Thrown when an Optimistic Concurrency Control (OCC) collision occurs
 * between two operations' state footprints: (W_1 ∩ (R_2 ∪ W_2)) ≠ ∅ (arXiv:2610.03140).
 */
export class FootprintConflictError extends EconaraDomainError {
  public readonly conflictingOperationId: string;
  public readonly currentOperationId: string;
  public readonly conflictingKeys: string[];
  public readonly readSet?: string[];
  public readonly writeSet?: string[];

  constructor(
    message: string,
    options: {
      conflictingOperationId: string;
      currentOperationId: string;
      conflictingKeys: string[];
      readSet?: string[];
      writeSet?: string[];
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_FOOTPRINT_CONFLICT", {
      conflictingOperationId: options.conflictingOperationId,
      currentOperationId: options.currentOperationId,
      conflictingKeys: options.conflictingKeys,
      readSet: options.readSet,
      writeSet: options.writeSet,
      ...options.details,
    });
    this.conflictingOperationId = options.conflictingOperationId;
    this.currentOperationId = options.currentOperationId;
    this.conflictingKeys = options.conflictingKeys;
    this.readSet = options.readSet;
    this.writeSet = options.writeSet;
  }
}

/**
 * Thrown when a cryptographic tamper check fails (hash mismatch, broken ledger chain,
 * or Merkle leaf inclusion proof mismatch).
 */
export class TamperEvidentHashMismatchError extends EconaraDomainError {
  public readonly expectedHash: string;
  public readonly actualHash: string;
  public readonly entryIndex?: number;
  public readonly leafIndex?: number;

  constructor(
    message: string,
    options: {
      expectedHash: string;
      actualHash: string;
      entryIndex?: number;
      leafIndex?: number;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_TAMPER_EVIDENT_HASH_MISMATCH", {
      expectedHash: options.expectedHash,
      actualHash: options.actualHash,
      entryIndex: options.entryIndex,
      leafIndex: options.leafIndex,
      ...options.details,
    });
    this.expectedHash = options.expectedHash;
    this.actualHash = options.actualHash;
    this.entryIndex = options.entryIndex;
    this.leafIndex = options.leafIndex;
  }
}

/**
 * Thrown when an illegal state transition is attempted in the 10-state deterministic FSM.
 */
export class InvalidStateTransitionError extends EconaraDomainError {
  public readonly currentState: string;
  public readonly attemptedState: string;
  public readonly operationId: string;
  public readonly validTransitions: string[];

  constructor(
    message: string,
    options: {
      currentState: string;
      attemptedState: string;
      operationId: string;
      validTransitions?: string[];
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_INVALID_STATE_TRANSITION", {
      currentState: options.currentState,
      attemptedState: options.attemptedState,
      operationId: options.operationId,
      validTransitions: options.validTransitions ?? [],
      ...options.details,
    });
    this.currentState = options.currentState;
    this.attemptedState = options.attemptedState;
    this.operationId = options.operationId;
    this.validTransitions = options.validTransitions ?? [];
  }
}

/**
 * Thrown when an actor lacks authority or required CapBAC roles,
 * or violates governance policies (e.g. Separation of Duties).
 */
export class UnauthorizedError extends EconaraDomainError {
  public readonly actorId: string;
  public readonly actorRoles: string[];
  public readonly requiredRoles?: string[];
  public readonly actionName?: string;

  constructor(
    message: string,
    options: {
      actorId: string;
      actorRoles: string[];
      requiredRoles?: string[];
      actionName?: string;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_UNAUTHORIZED", {
      actorId: options.actorId,
      actorRoles: options.actorRoles,
      requiredRoles: options.requiredRoles,
      actionName: options.actionName,
      ...options.details,
    });
    this.actorId = options.actorId;
    this.actorRoles = options.actorRoles;
    this.requiredRoles = options.requiredRoles;
    this.actionName = options.actionName;
  }
}

/**
 * Thrown when a resource reservation cannot be satisfied due to exhausted capacity
 * or exceeded monetary/resource spending budget.
 */
export class ResourceExhaustedError extends EconaraDomainError {
  public readonly resourceId: string;
  public readonly requestedAmount: number;
  public readonly availableCapacity: number;
  public readonly unit?: string;

  constructor(
    message: string,
    options: {
      resourceId: string;
      requestedAmount: number;
      availableCapacity: number;
      unit?: string;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_RESOURCE_EXHAUSTED", {
      resourceId: options.resourceId,
      requestedAmount: options.requestedAmount,
      availableCapacity: options.availableCapacity,
      unit: options.unit,
      ...options.details,
    });
    this.resourceId = options.resourceId;
    this.requestedAmount = options.requestedAmount;
    this.availableCapacity = options.availableCapacity;
    this.unit = options.unit;
  }
}

/**
 * Thrown when Business Operation Contract (BOC) definition or schema validation fails.
 */
export class BOCValidationError extends EconaraDomainError {
  public readonly contractName: string;
  public readonly validationErrors: Array<{ path?: string; message: string }>;

  constructor(
    message: string,
    options: {
      contractName: string;
      validationErrors: Array<{ path?: string; message: string }>;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_BOC_VALIDATION", {
      contractName: options.contractName,
      validationErrors: options.validationErrors,
      ...options.details,
    });
    this.contractName = options.contractName;
    this.validationErrors = options.validationErrors;
  }
}

/**
 * Thrown when an error occurs during distributed Saga step forward execution
 * or backward LIFO compensation.
 */
export class SagaExecutionError extends EconaraDomainError {
  public readonly sagaId: string;
  public readonly failedStepName: string;
  public readonly stepIndex: number;
  public readonly isCompensated: boolean;
  public readonly compensationErrors?: Array<{ stepName: string; error: string }>;

  constructor(
    message: string,
    options: {
      sagaId: string;
      failedStepName: string;
      stepIndex: number;
      isCompensated?: boolean;
      compensationErrors?: Array<{ stepName: string; error: string }>;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_SAGA_EXECUTION", {
      sagaId: options.sagaId,
      failedStepName: options.failedStepName,
      stepIndex: options.stepIndex,
      isCompensated: options.isCompensated ?? false,
      compensationErrors: options.compensationErrors,
      ...options.details,
    });
    this.sagaId = options.sagaId;
    this.failedStepName = options.failedStepName;
    this.stepIndex = options.stepIndex;
    this.isCompensated = options.isCompensated ?? false;
    this.compensationErrors = options.compensationErrors;
  }
}

/**
 * Thrown when an idempotency conflict occurs (e.g. identical idempotency key
 * with mismatched action name or payload hash).
 */
export class IdempotencyConflictError extends EconaraDomainError {
  public readonly idempotencyKey: string;
  public readonly existingOperationId: string;

  constructor(
    message: string,
    options: {
      idempotencyKey: string;
      existingOperationId: string;
      details?: Record<string, unknown>;
    }
  ) {
    super(message, "ERR_IDEMPOTENCY_CONFLICT", {
      idempotencyKey: options.idempotencyKey,
      existingOperationId: options.existingOperationId,
      ...options.details,
    });
    this.idempotencyKey = options.idempotencyKey;
    this.existingOperationId = options.existingOperationId;
  }
}

/**
 * Thrown when dynamic ontology definition, resource schema, or unit validation fails.
 */
export class OntologyValidationError extends EconaraDomainError {
  public readonly validationErrors: Array<{ path?: string; message: string }>;

  constructor(
    message: string,
    validationErrors?: Array<{ path?: string; message: string }>,
    context?: Record<string, unknown>
  ) {
    super(message, "ERR_ONTOLOGY_VALIDATION", {
      validationErrors: validationErrors ?? [],
      ...context,
    });
    this.validationErrors = validationErrors ?? [];
  }
}

