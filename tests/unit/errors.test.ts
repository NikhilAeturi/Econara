import test from "node:test";
import assert from "node:assert";
import {
  EconaraDomainError,
  InvariantViolationError,
  FootprintConflictError,
  TamperEvidentHashMismatchError,
  InvalidStateTransitionError,
  UnauthorizedError,
  ResourceExhaustedError,
  BOCValidationError,
  SagaExecutionError,
  IdempotencyConflictError,
} from "../../src/lib/kernel/errors";

test("EconaraDomainError base class behavior and serialization", () => {
  const err = new EconaraDomainError("Base error occurred", "ERR_CUSTOM", { extra: 123 });
  assert.strictEqual(err.message, "Base error occurred");
  assert.strictEqual(err.name, "EconaraDomainError");
  assert.strictEqual(err.code, "ERR_CUSTOM");
  assert.strictEqual(err.details.extra, 123);
  assert.ok(err.timestamp);
  assert.ok(err instanceof Error);
  assert.ok(err instanceof EconaraDomainError);

  const json = err.toJSON();
  assert.strictEqual(json.name, "EconaraDomainError");
  assert.strictEqual(json.code, "ERR_CUSTOM");
  assert.strictEqual(json.message, "Base error occurred");
  assert.strictEqual(json.details.extra, 123);
  assert.ok(typeof json.stack === "string");
});

test("InvariantViolationError captures formula and resource details", () => {
  const err = new InvariantViolationError("Resource conservation law violated: C_tot != C_avail + C_res", {
    invariantName: "resource_conservation",
    expected: 2000,
    actual: 1800,
    resourceId: "ad_budget_usd",
  });

  assert.ok(err instanceof Error);
  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof InvariantViolationError);
  assert.strictEqual(err.code, "ERR_INVARIANT_VIOLATION");
  assert.strictEqual(err.invariantName, "resource_conservation");
  assert.strictEqual(err.expected, 2000);
  assert.strictEqual(err.actual, 1800);
  assert.strictEqual(err.resourceId, "ad_budget_usd");

  const json = err.toJSON();
  assert.strictEqual(json.code, "ERR_INVARIANT_VIOLATION");
  assert.strictEqual(json.details.invariantName, "resource_conservation");
  assert.strictEqual(json.details.expected, 2000);
  assert.strictEqual(json.details.actual, 1800);
});

test("FootprintConflictError captures OCC write/read collision (arXiv:2610.03140)", () => {
  const err = new FootprintConflictError("OCC conflict detected on shared state footprint keys", {
    conflictingOperationId: "op_alpha_123",
    currentOperationId: "op_beta_456",
    conflictingKeys: ["account_balance", "inventory_sku_99"],
    readSet: ["account_balance"],
    writeSet: ["inventory_sku_99"],
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof FootprintConflictError);
  assert.strictEqual(err.code, "ERR_FOOTPRINT_CONFLICT");
  assert.strictEqual(err.conflictingOperationId, "op_alpha_123");
  assert.strictEqual(err.currentOperationId, "op_beta_456");
  assert.deepStrictEqual(err.conflictingKeys, ["account_balance", "inventory_sku_99"]);
  assert.deepStrictEqual(err.readSet, ["account_balance"]);
  assert.deepStrictEqual(err.writeSet, ["inventory_sku_99"]);
});

test("TamperEvidentHashMismatchError captures cryptographic audit failure", () => {
  const err = new TamperEvidentHashMismatchError("Ledger block hash mismatch: chain broken", {
    expectedHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    actualHash: "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb",
    entryIndex: 42,
    leafIndex: 7,
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof TamperEvidentHashMismatchError);
  assert.strictEqual(err.code, "ERR_TAMPER_EVIDENT_HASH_MISMATCH");
  assert.strictEqual(err.entryIndex, 42);
  assert.strictEqual(err.leafIndex, 7);
  assert.strictEqual(err.expectedHash, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});

test("InvalidStateTransitionError captures 10-state FSM violation", () => {
  const err = new InvalidStateTransitionError("Cannot execute operation in rejected state", {
    currentState: "rejected",
    attemptedState: "executing",
    operationId: "op_invalid_fsm_01",
    validTransitions: [],
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof InvalidStateTransitionError);
  assert.strictEqual(err.code, "ERR_INVALID_STATE_TRANSITION");
  assert.strictEqual(err.currentState, "rejected");
  assert.strictEqual(err.attemptedState, "executing");
  assert.strictEqual(err.operationId, "op_invalid_fsm_01");
  assert.deepStrictEqual(err.validTransitions, []);
});

test("UnauthorizedError captures CapBAC and governance rule violations", () => {
  const err = new UnauthorizedError("Actor lacks required role for approval", {
    actorId: "agent_campaign_strategist",
    actorRoles: ["marketing_agent"],
    requiredRoles: ["founder", "marketing_director"],
    actionName: "marketing.create_campaign",
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof UnauthorizedError);
  assert.strictEqual(err.code, "ERR_UNAUTHORIZED");
  assert.strictEqual(err.actorId, "agent_campaign_strategist");
  assert.deepStrictEqual(err.requiredRoles, ["founder", "marketing_director"]);
  assert.strictEqual(err.actionName, "marketing.create_campaign");
});

test("ResourceExhaustedError captures capacity and budget limit exhaustion", () => {
  const err = new ResourceExhaustedError("Insufficient available capacity for resource ad_budget_usd", {
    resourceId: "ad_budget_usd",
    requestedAmount: 800,
    availableCapacity: 450,
    unit: "USD",
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof ResourceExhaustedError);
  assert.strictEqual(err.code, "ERR_RESOURCE_EXHAUSTED");
  assert.strictEqual(err.resourceId, "ad_budget_usd");
  assert.strictEqual(err.requestedAmount, 800);
  assert.strictEqual(err.availableCapacity, 450);
  assert.strictEqual(err.unit, "USD");
});

test("BOCValidationError captures contract schema & precondition validation failures", () => {
  const err = new BOCValidationError("Business Operation Contract schema validation failed", {
    contractName: "marketing.create_campaign",
    validationErrors: [
      { path: "budget", message: "Budget must be greater than zero" },
      { path: "scheduledLaunchDate", message: "Invalid date format" },
    ],
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof BOCValidationError);
  assert.strictEqual(err.code, "ERR_BOC_VALIDATION");
  assert.strictEqual(err.contractName, "marketing.create_campaign");
  assert.strictEqual(err.validationErrors.length, 2);
  assert.strictEqual(err.validationErrors[0].path, "budget");
});

test("SagaExecutionError captures forward failure and backward compensation", () => {
  const err = new SagaExecutionError("Saga step execution failed at step 2, backward compensation completed", {
    sagaId: "saga_intercompany_fulfillment_99",
    failedStepName: "customs_clearance",
    stepIndex: 2,
    isCompensated: true,
    compensationErrors: [],
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof SagaExecutionError);
  assert.strictEqual(err.code, "ERR_SAGA_EXECUTION");
  assert.strictEqual(err.failedStepName, "customs_clearance");
  assert.strictEqual(err.stepIndex, 2);
  assert.strictEqual(err.isCompensated, true);
});

test("IdempotencyConflictError captures payload hash mismatch", () => {
  const err = new IdempotencyConflictError("Duplicate idempotency key submitted with differing action or payload", {
    idempotencyKey: "idem_abc_123",
    existingOperationId: "op_prev_789",
  });

  assert.ok(err instanceof EconaraDomainError);
  assert.ok(err instanceof IdempotencyConflictError);
  assert.strictEqual(err.code, "ERR_IDEMPOTENCY_CONFLICT");
  assert.strictEqual(err.idempotencyKey, "idem_abc_123");
  assert.strictEqual(err.existingOperationId, "op_prev_789");
});

test("Polymorphic catch and discriminated union by code", () => {
  const errors: EconaraDomainError[] = [
    new InvariantViolationError("inv", { invariantName: "i", expected: 1, actual: 2 }),
    new FootprintConflictError("fp", { conflictingOperationId: "1", currentOperationId: "2", conflictingKeys: ["k"] }),
    new ResourceExhaustedError("re", { resourceId: "r", requestedAmount: 10, availableCapacity: 5 }),
  ];

  for (const err of errors) {
    assert.ok(err instanceof EconaraDomainError);
    switch (err.code) {
      case "ERR_INVARIANT_VIOLATION":
        assert.ok(err instanceof InvariantViolationError);
        break;
      case "ERR_FOOTPRINT_CONFLICT":
        assert.ok(err instanceof FootprintConflictError);
        break;
      case "ERR_RESOURCE_EXHAUSTED":
        assert.ok(err instanceof ResourceExhaustedError);
        break;
      default:
        assert.fail(`Unexpected error code ${err.code}`);
    }
  }
});
