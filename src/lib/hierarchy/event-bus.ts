import { ScopedHierarchyEvent, EventScopeFilter } from "./types";
import { RuntimeEventBus } from "../runtime/events";

export class ScopedHierarchyEventBus {
  private subscribers: Array<{
    id: string;
    filter: EventScopeFilter;
    handler: (event: ScopedHierarchyEvent) => void;
  }> = [];

  constructor(private readonly baseBus?: RuntimeEventBus) {}

  /**
   * Emits a scoped hierarchy event to all matching subscribers.
   * If a base RuntimeEventBus is present, also forward event.
   */
  public emit(event: ScopedHierarchyEvent): boolean {
    let deliveredCount = 0;

    for (const sub of this.subscribers) {
      if (this.matchesFilter(event, sub.filter)) {
        try {
          sub.handler(event);
          deliveredCount++;
        } catch (err) {
          console.error("Error in ScopedHierarchyEventBus subscriber handler:", err);
        }
      }
    }

    if (this.baseBus && (event as any).type) {
      try {
        this.baseBus.emitEvent(event as any);
      } catch {
        // Ignore forward errors
      }
    }

    return deliveredCount > 0;
  }

  /**
   * Subscribes a listener to events matching the scope filter.
   * Returns an unsubscribe function.
   */
  public subscribe(
    filter: EventScopeFilter,
    handler: (event: ScopedHierarchyEvent) => void
  ): () => void {
    const id = `sub-${Math.random().toString(36).slice(2, 9)}`;
    this.subscribers.push({ id, filter, handler });

    return () => {
      this.subscribers = this.subscribers.filter((s) => s.id !== id);
    };
  }

  /**
   * Returns count of active subscribers.
   */
  public getSubscriberCount(): number {
    return this.subscribers.length;
  }

  /**
   * Scope filter matching logic:
   * 1. Company check: if filter.companyId specified, must match event.companyId.
   * 2. Workspace check:
   *    - If filter.workspaceId specified:
   *      - event.workspaceId must match filter.workspaceId.
   *      - If filter.projectId specified: event.projectId must match filter.projectId.
   *      - If filter.projectId not specified: delivers both workspace events and child project events in that workspace.
   *    - If filter.workspaceId not specified:
   *      - If filter.projectId specified: event.projectId must match filter.projectId.
   * 3. Event type check: if filter.eventTypes specified, event.type must be included.
   */
  public matchesFilter(event: ScopedHierarchyEvent, filter: EventScopeFilter): boolean {
    // 1. Company level check
    if (filter.companyId && filter.companyId !== event.companyId) {
      return false;
    }

    // 2. Workspace level check
    if (filter.workspaceId) {
      // Must belong to this workspace
      if (event.workspaceId !== filter.workspaceId) {
        return false;
      }

      // 3. Project level check within workspace
      if (filter.projectId) {
        // Project subscribers only receive events targeted to their specific project
        if (event.projectId !== filter.projectId) {
          return false;
        }
      }
    } else if (filter.projectId) {
      // Direct projectId filter
      if (event.projectId !== filter.projectId) {
        return false;
      }
    }

    // 4. Event types check
    if (filter.eventTypes && filter.eventTypes.length > 0) {
      if (!filter.eventTypes.includes("*") && !filter.eventTypes.includes(event.type)) {
        return false;
      }
    }

    return true;
  }
}
