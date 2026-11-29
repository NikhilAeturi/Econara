import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { can, requirePermission, resolveScope } from "@/lib/core/authority";
import { recentScopeActivity } from "@/lib/core/scoped-audit";
import { scopeContains } from "@/lib/hierarchy/state-paths";
import type { HierarchyScope } from "@/lib/hierarchy/types";
import type { OCCContentionEvent, PresenceEvent } from "@/lib/multiplayer/types";
import { runtimeService } from "@/lib/runtime-service";
import type { LedgerBlockEvent } from "@/lib/runtime/events";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    requirePermission(runtime, principal, "core:view", scope);
    const bytes = new TextEncoder();
    let cleanup = () => {};
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let writing = false;
        let dirty = true;
        let presence: HierarchyScope | undefined;
        let conflict: OCCContentionEvent | undefined;
        let previous: string | undefined;
        const emit = (event: string, data: unknown) => controller.enqueue(bytes.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        const onLedger = (event: LedgerBlockEvent) => { if (event.companyId === scope.companyId) dirty = true; };
        const onPresence = (event: PresenceEvent) => { if (scopeContains(scope, event.scope)) presence = event.scope; };
        const onConflict = (event: OCCContentionEvent) => {
          const at = { ...event, level: event.projectId ? "project" : event.workspaceId ? "workspace" : "company" } as HierarchyScope;
          if (scopeContains(scope, at)) conflict = event;
        };
        let ticks = 0;
        async function flush() {
          if (writing || closed) return;
          const heartbeat = ++ticks % 15 === 0;
          if (!dirty && !presence && !conflict && !heartbeat) return;
          writing = true;
          try {
            const { principal: current } = await authenticateRequest(request, scope.companyId);
            if (closed) return;
            requirePermission(runtime, current, "core:view", scope);
            if ((controller.desiredSize ?? 0) < 1) { cleanup(); return; }
            if (dirty) {
              dirty = false;
              const recent = recentScopeActivity(runtime.ledger, scope, destination => can(runtime, current, "core:view", destination));
              const fingerprint = recent.map(row => row.hash).join(",");
              if (previous !== fingerprint) { previous = fingerprint; emit("activity", recent); }
            }
            if (presence && can(runtime, current, "core:view", presence)) emit("presence", {});
            if (conflict && can(runtime, current, "core:view", resolveScope(runtime, conflict))) emit("contention", conflict);
            presence = undefined; conflict = undefined;
            if (heartbeat) controller.enqueue(bytes.encode(": keepalive\n\n"));
          } catch { cleanup(); }
          finally { writing = false; }
        }
        runtime.eventBus.on("ledger_block", onLedger);
        runtimeService.eventBus.on("presence_update", onPresence);
        runtimeService.eventBus.on("occ_contention", onConflict);
        const timer = setInterval(() => void flush(), 1000);
        cleanup = () => {
          if (closed) return;
          closed = true;
          clearInterval(timer);
          runtime.eventBus.off("ledger_block", onLedger);
          runtimeService.eventBus.off("presence_update", onPresence);
          runtimeService.eventBus.off("occ_contention", onConflict);
          request.signal.removeEventListener("abort", cleanup);
          try { controller.close(); } catch { /* Client cancelled the stream. */ }
        };
        if (request.signal.aborted) cleanup();
        else { request.signal.addEventListener("abort", cleanup, { once: true }); void flush(); }
      },
      cancel() { cleanup(); },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
  } catch (error) { return coreFailure(error); }
}
