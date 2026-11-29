import { SagaStepExecutionRecord, SagaState, SagaLogEvent } from "./types";
import { CryptographicLedger } from "../crypto/ledger";

/**
 * Durable Saga Execution Log (arXiv:2608.13900)
 * 
 * Provides an append-only, tamper-evident cryptographic event journal
 * for distributed saga lifecycles, auditing, and deterministic state recovery.
 */
export class SagaLog {
  private readonly ledger: CryptographicLedger;
  private readonly stepRecords: Map<string, Map<string, SagaStepExecutionRecord>> = new Map();

  constructor(existingLedger?: CryptographicLedger) {
    this.ledger = existingLedger ?? new CryptographicLedger();
  }

  /**
   * Records a step execution outcome.
   */
  public recordStep(sagaId: string, record: SagaStepExecutionRecord): void {
    if (!this.stepRecords.has(sagaId)) {
      this.stepRecords.set(sagaId, new Map());
    }
    this.stepRecords.get(sagaId)!.set(record.stepName, { ...record });

    this.ledger.append("SAGA_STEP_RECORDED", {
      sagaId,
      stepName: record.stepName,
      status: record.status,
      startedAt: record.startedAt,
      completedAt: record.completedAt,
    });
  }

  /**
   * Retrieves a recorded step execution record.
   */
  public getStep(sagaId: string, stepName: string): SagaStepExecutionRecord | undefined {
    return this.stepRecords.get(sagaId)?.get(stepName);
  }

  /**
   * Records an explicit lifecycle event in the saga trail.
   */
  public recordEvent(event: SagaLogEvent): void {
    const timestamp = event.timestamp ?? new Date().toISOString();
    const entry = { ...event, timestamp };
    this.ledger.append(event.type, entry);
  }

  /**
   * Queries chronological events filtered by saga ID.
   */
  public getEventsForSaga(sagaId: string): SagaLogEvent[] {
    return this.ledger.getEntries()
      .filter(({ payload }) => payload.sagaId === sagaId && typeof payload.seq === "number")
      .map(({ payload }) => payload as SagaLogEvent);
  }

  /**
   * Recovers saga state from the durable audit ledger.
   */
  public recoverSagaState(sagaId: string): { status: SagaState; sagaId: string; [key: string]: unknown } {
    const events = this.ledger.getEntries().filter(({ payload }) => payload.sagaId === sagaId);

    const transitions: Partial<Record<string, SagaState>> = {
      SAGA_STARTED: "running",
      WORKFLOW_STARTED: "running",
      COMPENSATION_STARTED: "compensating",
      SAGA_COMPENSATING: "compensating",
      SAGA_COMPLETED: "completed",
      WORKFLOW_COMPLETED: "completed",
      SAGA_COMPENSATED: "compensated",
      WORKFLOW_COMPENSATED: "compensated",
      SAGA_FAILED: "failed",
      WORKFLOW_FAILED: "failed",
    };
    let status: SagaState = "pending";
    for (const event of events) status = transitions[event.type] ?? status;

    return { status, sagaId, recoveredFrom: "audit_ledger" };
  }

  /**
   * Reconstructs terminal saga state by replaying the chronological event trail.
   */
  public reconstructSagaState(sagaId: string): SagaState {
    const recovered = this.recoverSagaState(sagaId);
    return recovered.status;
  }

  /**
   * Returns the underlying cryptographic ledger.
   */
  public getLedger(): CryptographicLedger {
    return this.ledger;
  }
}
