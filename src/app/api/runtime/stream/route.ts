import { runtimeService } from "@/lib/runtime-service";
import { omitRestrictedAuditDetails } from "@/lib/crypto/ledger-redactions";
import {
  RuntimeEvent,
  FSMTransitionEvent,
  LedgerBlockEvent,
  GovernanceUpdateEvent,
  CapacityUpdateEvent,
  HeartbeatEvent,
  TelemetryIngestEvent,
} from "@/lib/runtime/events";
import type { PresenceEvent, OCCContentionEvent } from "@/lib/multiplayer/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const companyId = new URL(request.url).searchParams.get("companyId") || runtimeService.companyId;
  if (!runtimeService.hostRuntime.getTenant(companyId)) return new Response(null, { status: 404 });
  const tenant = await runtimeService.ready(companyId);
  const encoder = new TextEncoder();

  function formatSSE(event: string, data: unknown, id?: string | number): Uint8Array {
    let msg = "";
    if (id !== undefined) {
      msg += `id: ${id}\n`;
    }
    msg += `event: ${event}\n`;
    msg += `data: ${JSON.stringify(data)}\n\n`;
    return encoder.encode(msg);
  }

  let cleanupFn: (() => void) | null = null;

  const stream = new ReadableStream({
    start(controller) {
      let isCleanedUp = false;
      let isClosed = false;

      // Event listener references (needed for cleanup)
      let onFsmTransition: ((evt: FSMTransitionEvent) => void) | null = null;
      let onLedgerBlock: ((evt: LedgerBlockEvent) => void) | null = null;
      let onGovernanceUpdate: ((evt: GovernanceUpdateEvent) => void) | null = null;
      let onCapacityUpdate: ((evt: CapacityUpdateEvent) => void) | null = null;
      let onHeartbeat: ((evt: HeartbeatEvent) => void) | null = null;
      let onTelemetryIngest: ((evt: TelemetryIngestEvent) => void) | null = null;
      let onPresenceUpdate: ((evt: PresenceEvent) => void) | null = null;
      let onOccContention: ((evt: OCCContentionEvent) => void) | null = null;
      let heartbeatInterval: NodeJS.Timeout | null = null;
      const targetBus = tenant.eventBus;

      // Cleanup function to prevent memory leaks
      const cleanup = () => {
        if (isCleanedUp) return;
        isCleanedUp = true;
        request.signal.removeEventListener("abort", cleanup);
        isClosed = true;
        if (heartbeatInterval) {
          clearInterval(heartbeatInterval);
          heartbeatInterval = null;
        }
        if (onFsmTransition) targetBus.off("fsm_transition", onFsmTransition);
        if (onLedgerBlock) targetBus.off("ledger_block", onLedgerBlock);
        if (onGovernanceUpdate) targetBus.off("governance_update", onGovernanceUpdate);
        if (onCapacityUpdate) targetBus.off("capacity_update", onCapacityUpdate);
        if (onHeartbeat) targetBus.off("heartbeat", onHeartbeat);
        if (onTelemetryIngest) targetBus.off("telemetry_ingested", onTelemetryIngest);
        if (onPresenceUpdate) targetBus.off("presence_update", onPresenceUpdate as any);
        if (onOccContention) targetBus.off("occ_contention", onOccContention as any);
        try {
          controller.close();
        } catch {
          // Ignore if already closed
        }
      };

      cleanupFn = cleanup;

      // Handle pre-aborted signal on arrival
      if (request.signal.aborted) {
        cleanup();
        return;
      }

      request.signal.addEventListener("abort", cleanup, { once: true });

      const safeEnqueue = (chunk: Uint8Array) => {
        if (isClosed || isCleanedUp) return;
        try {
          if ((controller.desiredSize ?? 0) < -256) return cleanup();
          controller.enqueue(chunk);
        } catch {
          // Stream controller may be closed by consumer
          isClosed = true;
          cleanup();
        }
      };

      // 1. Initial connection handshake
      safeEnqueue(
        formatSSE("connected", {
          status: "connected",
          companyId: companyId,
          timestamp: new Date().toISOString(),
        })
      );

      // Replay missed ledger blocks if Last-Event-ID header is present
      const lastEventId = request.headers.get("last-event-id");
      if (lastEventId) {
        const lastSeq = /^\d+$/.test(lastEventId) ? Number(lastEventId) : NaN;
        if (!isNaN(lastSeq)) {
          const entries = tenant.ledger.getEntries();
          for (const entry of entries) {
            if (entry.sequence > lastSeq) {
              safeEnqueue(
                formatSSE(
                  "ledger_block",
                  {
                    type: "ledger_block",
                    companyId: companyId,
                    block: omitRestrictedAuditDetails(entry),
                    sequence: entry.sequence,
                    hash: entry.hash,
                    previousHash: entry.previousHash,
                    payloadType: entry.type,
                    timestamp: entry.timestamp,
                  },
                  entry.sequence
                )
              );
            }
          }
        }
      }

      // 2. Event listeners on runtime event bus
      onFsmTransition = (evt: FSMTransitionEvent) => {
        safeEnqueue(formatSSE("fsm_transition", evt));
      };

      onLedgerBlock = (evt: LedgerBlockEvent) => {
        safeEnqueue(formatSSE("ledger_block", evt, evt.sequence));
      };

      onGovernanceUpdate = (evt: GovernanceUpdateEvent) => {
        safeEnqueue(formatSSE("governance_update", evt));
      };

      onCapacityUpdate = (evt: CapacityUpdateEvent) => {
        safeEnqueue(formatSSE("capacity_update", evt));
      };

      onHeartbeat = (evt: HeartbeatEvent) => {
        safeEnqueue(formatSSE("heartbeat", evt));
      };

      onTelemetryIngest = (evt: TelemetryIngestEvent) => {
        safeEnqueue(formatSSE("telemetry_ingested", evt));
      };

      onPresenceUpdate = (evt: PresenceEvent) => {
        safeEnqueue(formatSSE("presence_update", evt));
      };

      onOccContention = (evt: OCCContentionEvent) => {
        safeEnqueue(formatSSE("occ_contention", evt));
      };

      targetBus.on("fsm_transition", onFsmTransition);
      targetBus.on("ledger_block", onLedgerBlock);
      targetBus.on("governance_update", onGovernanceUpdate);
      targetBus.on("capacity_update", onCapacityUpdate);
      targetBus.on("heartbeat", onHeartbeat);
      targetBus.on("telemetry_ingested", onTelemetryIngest);
      targetBus.on("presence_update", onPresenceUpdate as any);
      targetBus.on("occ_contention", onOccContention as any);

      // 3. Periodic 30s keep-alive heartbeat ping
      heartbeatInterval = setInterval(() => {
        if (isClosed || isCleanedUp) return;
        safeEnqueue(
          formatSSE("heartbeat", {
            type: "heartbeat",
            timestamp: new Date().toISOString(),
          })
        );
      }, 30000);

      if (typeof heartbeatInterval.unref === "function") {
        heartbeatInterval.unref();
      }

      // Check again in case abort occurred during setup
      if (request.signal.aborted) {
        cleanup();
        return;
      }
    },
    cancel() {
      if (cleanupFn) {
        cleanupFn();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Content-Encoding": "none",
    },
  });
}
