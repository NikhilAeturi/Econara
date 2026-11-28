import {
  SagaDefinition,
  SagaStepDefinition,
  SagaExecutionContext,
  SagaExecutionRecord,
  SagaStepExecutionRecord,
  SagaState,
} from "../kernel/types";

export type {
  SagaDefinition,
  SagaStepDefinition,
  SagaExecutionContext,
  SagaExecutionRecord,
  SagaStepExecutionRecord,
  SagaState,
};

export interface SagaLogEvent {
  seq: number;
  type: string;
  sagaId: string;
  step?: string;
  timestamp?: string;
  payload?: unknown;
  [key: string]: unknown;
}
