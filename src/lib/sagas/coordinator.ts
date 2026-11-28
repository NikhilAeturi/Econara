import { randomUUID } from "node:crypto";
import {
  SagaDefinition,
  SagaExecutionRecord,
  SagaStepExecutionRecord,
  SagaExecutionContext,
} from "./types";
import { SagaExecutionError } from "../kernel/errors";

/**
 * Distributed Saga Coordinator (arXiv:2608.13900)
 * 
 * Manages deterministic forward execution of distributed business operations
 * and reverse LIFO compensation across autonomous multi-company runtimes.
 */
export class SagaCoordinator {
  private readonly sagas: Map<string, SagaDefinition> = new Map();

  /**
   * Registers a saga definition with its sequential forward and compensating steps.
   */
  public defineSaga(definition: SagaDefinition): this {
    this.sagas.set(definition.name, definition);
    return this;
  }

  /**
   * Retrieves a registered saga definition.
   */
  public getSaga(name: string): SagaDefinition | undefined {
    return this.sagas.get(name);
  }

  /**
   * Executes a registered distributed saga sequentially.
   * - Forward path: executes steps sequentially, propagating intermediate outputs into context.
   * - Failure path: halts forward progress and executes reverse LIFO compensation on completed steps.
   */
  public async executeSaga(
    sagaName: string,
    initialPayload: unknown
  ): Promise<SagaExecutionRecord> {
    const saga = this.sagas.get(sagaName);
    if (!saga) {
      throw new Error(`Saga '${sagaName}' is not registered`);
    }

    const sagaId = randomUUID();
    const startedAt = new Date().toISOString();
    const completedSteps: string[] = [];
    const compensatedSteps: string[] = [];
    const stepResults: Record<string, SagaStepExecutionRecord> = {};
    const stepOutputs: Record<string, unknown> = {};
    const compensationErrors: Error[] = [];

    const steps = saga.steps ?? [];

    // Empty saga boundary condition
    if (steps.length === 0) {
      return {
        id: sagaId,
        sagaName,
        status: "completed",
        currentStepIndex: 0,
        completedSteps: [],
        compensatedSteps: [],
        stepResults: {},
        initialPayload,
        finalOutput: {},
        startedAt,
        completedAt: new Date().toISOString(),
      };
    }

    let failedStepIndex = -1;
    let failureError: Error | null = null;

    // ── Forward Sequential Execution ──
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const stepStartTime = new Date().toISOString();

      const context: SagaExecutionContext = {
        sagaId,
        stepIndex: i,
        stepOutputs: { ...stepOutputs },
        metadata: {},
      };

      stepResults[step.name] = {
        stepName: step.name,
        status: "running",
        input: initialPayload,
        startedAt: stepStartTime,
      };

      try {
        const output = await step.execute(initialPayload, context);
        stepOutputs[step.name] = output;
        completedSteps.push(step.name);

        stepResults[step.name] = {
          stepName: step.name,
          status: "succeeded",
          input: initialPayload,
          output,
          startedAt: stepStartTime,
          completedAt: new Date().toISOString(),
        };
      } catch (err: any) {
        failedStepIndex = i;
        failureError = err instanceof Error ? err : new Error(String(err));

        stepResults[step.name] = {
          stepName: step.name,
          status: "failed",
          input: initialPayload,
          error: failureError.message,
          startedAt: stepStartTime,
          completedAt: new Date().toISOString(),
        };
        // Halt forward execution immediately
        break;
      }
    }

    // ── Happy Path Completion ──
    if (failedStepIndex === -1) {
      return {
        id: sagaId,
        sagaName,
        status: "completed",
        currentStepIndex: steps.length,
        completedSteps,
        compensatedSteps: [],
        stepResults,
        initialPayload,
        finalOutput: { ...stepOutputs },
        startedAt,
        completedAt: new Date().toISOString(),
      };
    }

    // ── Reverse LIFO Compensation Path ──
    // Compensate only previously completed steps in reverse order (excluding the failed step)
    const stepsToCompensate = [...completedSteps].reverse();

    for (const completedStepName of stepsToCompensate) {
      const stepDef = steps.find((s) => s.name === completedStepName);
      if (stepDef?.compensate) {
        const completedOutput = stepResults[completedStepName]?.output ?? null;
        const compContext: SagaExecutionContext = {
          sagaId,
          stepIndex: failedStepIndex,
          stepOutputs: { ...stepOutputs },
          metadata: {},
        };

        try {
          await stepDef.compensate(initialPayload, completedOutput, compContext);
          compensatedSteps.push(completedStepName);
        } catch (compErr: any) {
          compensationErrors.push(
            compErr instanceof Error ? compErr : new Error(String(compErr))
          );
          // Even if one compensation fails, continue executing remaining compensations
          compensatedSteps.push(completedStepName);
        }
      }
    }

    const finalStatus = compensatedSteps.length > 0 ? "compensated" : "failed";

    return {
      id: sagaId,
      sagaName,
      status: finalStatus,
      currentStepIndex: failedStepIndex,
      completedSteps,
      compensatedSteps,
      stepResults,
      initialPayload,
      error: failureError?.message,
      startedAt,
      completedAt: new Date().toISOString(),
    };
  }
}
