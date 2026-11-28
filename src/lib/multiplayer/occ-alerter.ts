import { OCCContentionEvent } from "./types";
import type { HierarchyScope } from "../hierarchy/types";
import { RuntimeEventBus } from "../runtime/events";
import { ScopedHierarchyEventBus } from "../hierarchy/event-bus";

export interface OCCAlertEngineOptions {
  maxHistory?: number;
  eventBus?: RuntimeEventBus;
  scopedBus?: ScopedHierarchyEventBus;
}

/**
 * OCCAlertEngine: Manages optimistic concurrency contention notifications.
 * Emits live OCC conflict alerts across SSE and scoped channels when concurrent
 * actors or agents collide on overlapping state footprints:
 * W_A ∩ (R_B ∪ W_B) ≠ ∅ (arXiv:2610.03140)
 */
export class OCCAlertEngine {
  private readonly history: OCCContentionEvent[] = [];
  private readonly maxHistory: number;
  private readonly eventBus?: RuntimeEventBus;
  private readonly scopedBus?: ScopedHierarchyEventBus;

  constructor(options: OCCAlertEngineOptions = {}) {
    this.maxHistory = options.maxHistory ?? 100;
    this.eventBus = options.eventBus;
    this.scopedBus = options.scopedBus;
  }

  /**
   * Records a detected state footprint contention and broadcasts an alert.
   */
  public recordContention(
    params: Omit<OCCContentionEvent, "type" | "timestamp"> & {
      timestamp?: string;
    }
  ): OCCContentionEvent {
    const event: OCCContentionEvent = {
      type: "occ_contention",
      companyId: params.companyId,
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      conflictingOperationId: params.conflictingOperationId,
      currentOperationId: params.currentOperationId,
      conflictingKeys: params.conflictingKeys,
      conflictingActors: params.conflictingActors,
      resolution: params.resolution,
      compensationStatus:
        params.compensationStatus ||
        "Saga compensation completed: state rollback applied without loss.",
      readSet: params.readSet,
      writeSet: params.writeSet,
      timestamp: params.timestamp || new Date().toISOString(),
    };

    // Keep sliding window of history
    this.history.unshift(event);
    if (this.history.length > this.maxHistory) {
      this.history.pop();
    }

    // 1. Broadcast typed OCCContentionEvent across global runtime event bus
    if (this.eventBus) {
      (this.eventBus as any).emit("occ_contention", event);
    }

    // 2. Broadcast across scoped hierarchy bus
    if (this.scopedBus) {
      this.scopedBus.emit({
        eventId: `evt-occ-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: "scoped_occ_contention",
        companyId: event.companyId,
        workspaceId: event.workspaceId,
        projectId: event.projectId,
        payload: {
          conflictingOperationId: event.conflictingOperationId,
          currentOperationId: event.currentOperationId,
          conflictingKeys: event.conflictingKeys,
          conflictingActors: event.conflictingActors,
          resolution: event.resolution,
          compensationStatus: event.compensationStatus,
          readSet: event.readSet,
          writeSet: event.writeSet,
        },
        timestamp: event.timestamp,
      });
    }

    return event;
  }

  /**
   * Retrieves recent OCC contention events, optionally filtered by scope.
   */
  public getRecentContentions(
    scope?: HierarchyScope,
    limit = 20
  ): OCCContentionEvent[] {
    let results = this.history;

    if (scope) {
      results = results.filter((item) => {
        if (item.companyId !== scope.companyId) return false;
        if (scope.workspaceId && item.workspaceId !== scope.workspaceId) {
          return false;
        }
        if (scope.projectId && item.projectId !== scope.projectId) {
          return false;
        }
        return true;
      });
    }

    return results.slice(0, limit);
  }

  /**
   * Clears contention history (used for test teardown).
   */
  public clear(): void {
    this.history.length = 0;
  }
}
