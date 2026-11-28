import { z } from "zod";
import { OperationContract, ActionPolicy, ExecutionContext, Actor } from "./types";

/**
 * Type-safe Factory / Fluent Builder for defining Business Operation Contracts.
 * 
 * Provides inference for Input and Output schemas, strict policy definitions,
 * deterministic preconditions, resource reservations, and evidence verification.
 */
export function defineAction<TInput, TOutput>(config: {
  name: string;
  version?: string;
  description: string;
  schema: z.ZodType<TInput>;
  preconditions?: Array<{
    name: string;
    check: (input: TInput, actor: Actor) => Promise<boolean> | boolean;
  }>;
  reservation?: (input: TInput) => { resourceId: string; amount: number } | null;
  policy: ActionPolicy;
  execute: (input: TInput, ctx: ExecutionContext) => Promise<TOutput>;
  verify?: (output: TOutput, ctx: ExecutionContext) => Promise<boolean> | boolean;
  compensate?: (input: TInput, output: TOutput | null, ctx: ExecutionContext) => Promise<void>;
}): OperationContract<TInput, TOutput> {
  return {
    name: config.name,
    version: config.version || "1.0.0",
    description: config.description,
    schema: config.schema,
    preconditions: config.preconditions,
    reservation: config.reservation,
    policy: config.policy,
    execute: config.execute,
    verify: config.verify,
    compensate: config.compensate,
  };
}
