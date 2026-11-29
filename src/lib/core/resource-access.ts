import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { can, type Principal } from "./authority";
import type { ResourceOperation } from "./resource-types";

export function canReadResourceOperation(runtime: ManagedCompanyRuntime, actor: Principal, operation: ResourceOperation): boolean {
  return can(runtime, actor, "core:view", operation.scope) &&
    (!operation.destination || can(runtime, actor, "core:view", operation.destination));
}

export function canReviewResourceOperation(runtime: ManagedCompanyRuntime, actor: Principal, operation: ResourceOperation): boolean {
  return actor.category === "human" && can(runtime, actor, "core:approve", operation.scope) &&
    (!operation.destination || can(runtime, actor, "core:approve", operation.destination));
}

export function resourceOperationActions(runtime: ManagedCompanyRuntime, actor: Principal, operation: ResourceOperation) {
  const owns = actor.actorId === operation.requester.id;
  const reviewer = canReviewResourceOperation(runtime, actor, operation);
  const requester = owns && can(runtime, actor, "core:request", operation.scope);
  return {
    canReview: operation.status === "requested" && reviewer && !owns,
    canComplete: operation.status === "reserved" && (reviewer || requester),
    canWithdraw: operation.status === "requested" && requester,
  };
}
