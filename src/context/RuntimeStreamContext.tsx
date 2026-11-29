"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import { Resource } from "@/lib/kernel/types";
import { useHierarchy } from "@/context/HierarchyContext";
import { useCapBACAuth } from "@/context/CapBACAuthContext";

export type StreamConnectionStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface LedgerBlockPayload {
  sequence: number;
  hash: string;
  previousHash: string;
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
  signature?: string;
  signerPublicKey?: string;
}

export interface InvariantHealthStatus {
  isConserved: boolean;
  maxDelta: number;
  resourceCount: number;
  lastVerifiedAt: string;
  failingResourceId?: string;
}

export interface ApprovalItem {
  id: string;
  operationId: string;
  actionName: string;
  requester: { id: string; name: string; roles: string[] };
  amount?: number;
  resourceId?: string;
  reason?: string;
  status: string;
  createdAt: string;
}

export interface TelemetryStreamItem {
  companyId: string;
  connectorId: string;
  connectorName: string;
  protocol: string;
  payloadHash: string;
  merkleRoot?: string;
  packetCount: number;
  timestamp: string;
  verified: boolean;
  metadata?: Record<string, unknown>;
}

export interface RuntimeStreamContextValue {
  status: StreamConnectionStatus;
  lastPing: string | null;
  pendingApprovals: ApprovalItem[];
  ledgerEntries: LedgerBlockPayload[];
  resources: Resource[];
  operations: any[];
  latestBlock: LedgerBlockPayload | null;
  invariantHealth: InvariantHealthStatus;
  latestTelemetry: TelemetryStreamItem | null;
  telemetryPackets: TelemetryStreamItem[];
  reconnect: () => void;
  submitApprovalAction: (
    approvalId: string,
    action: "approve" | "reject",
    reason?: string
  ) => Promise<{ success: boolean; error?: string }>;
}

const RuntimeStreamContext = createContext<RuntimeStreamContextValue | null>(null);

export function RuntimeStreamProvider({ children }: { children: ReactNode }) {
  const { activeCompanyId } = useHierarchy();
  const { operator } = useCapBACAuth();
  const companyQuery = `companyId=${encodeURIComponent(activeCompanyId)}`;
  const [status, setStatus] = useState<StreamConnectionStatus>("connecting");
  const [lastPing, setLastPing] = useState<string | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalItem[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerBlockPayload[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [operations, setOperations] = useState<any[]>([]);
  const [latestBlock, setLatestBlock] = useState<LedgerBlockPayload | null>(null);
  const [latestTelemetry, setLatestTelemetry] = useState<TelemetryStreamItem | null>(null);
  const [telemetryPackets, setTelemetryPackets] = useState<TelemetryStreamItem[]>([]);

  const eventSourceRef = useRef<EventSource | null>(null);
  const retryCountRef = useRef<number>(0);
  const retryTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastEventTimeRef = useRef<number>(Date.now());
  const statusRef = useRef<StreamConnectionStatus>(status);
  statusRef.current = status;

  // Invariant health calculator verifying C_tot = C_avail + C_res within 1e-9
  const calculateInvariantHealth = useCallback((resList: Resource[]): InvariantHealthStatus => {
    let maxDelta = 0;
    let failingId: string | undefined = undefined;

    for (const r of resList) {
      const delta = Math.abs(r.totalCapacity - (r.availableCapacity + r.reservedCapacity));
      if (delta > maxDelta) {
        maxDelta = delta;
        if (delta >= 1e-9) failingId = r.id;
      }
    }

    return {
      isConserved: maxDelta < 1e-9,
      maxDelta,
      resourceCount: resList.length,
      lastVerifiedAt: new Date().toISOString(),
      failingResourceId: failingId,
    };
  }, []);

  const [invariantHealth, setInvariantHealth] = useState<InvariantHealthStatus>({
    isConserved: true,
    maxDelta: 0,
    resourceCount: 0,
    lastVerifiedAt: new Date().toISOString(),
  });

  // Snapshot fetcher to hydrate state on mount and on reconnect
  const fetchSnapshot = useCallback(async () => {
    if (!activeCompanyId || !operator) return;
    try {
      const [allRes, opsRes] = await Promise.all([
        fetch(`/api/runtime?${companyQuery}`),
        fetch(`/api/runtime?${companyQuery}&section=operations`),
      ]);

      if (allRes.ok) {
        const allData = await allRes.json();
        if (allData.resources) {
          setResources(allData.resources);
          setInvariantHealth(calculateInvariantHealth(allData.resources));
        }
        if (allData.operations) {
          setOperations(allData.operations);
        }
      }

      if (opsRes.ok) {
        const opsData = await opsRes.json();
        if (opsData.pendingApprovals) {
          setPendingApprovals(opsData.pendingApprovals);
        }
        if (opsData.ledgerEntries && opsData.ledgerEntries.length > 0) {
          const mapped: LedgerBlockPayload[] = opsData.ledgerEntries.map((e: any) => ({
            sequence: e.sequence ?? e.index ?? 0,
            hash: e.hash,
            previousHash: e.previousHash,
            type: e.type,
            timestamp: e.timestamp,
            payload: e.payload,
          }));
          setLedgerEntries(mapped);
          setLatestBlock(mapped[mapped.length - 1]);
        }
      }
    } catch (err) {
      console.warn("Failed to fetch runtime snapshot:", err);
    }
  }, [calculateInvariantHealth, activeCompanyId, companyQuery, operator]);

  // Connect to SSE stream
  const connectStream = useCallback(() => {
    if (!activeCompanyId || !operator) return;

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }

    setStatus(retryCountRef.current === 0 ? "connecting" : "reconnecting");

    const es = new EventSource(`/api/runtime/stream?${companyQuery}`);
    eventSourceRef.current = es;

    es.onopen = () => {
      setStatus("connected");
      retryCountRef.current = 0;
      lastEventTimeRef.current = Date.now();
      fetchSnapshot();
    };

    es.onerror = () => {
      es.close();
      eventSourceRef.current = null;
      setStatus("error");

      const delay = Math.min(
        1000 * Math.pow(1.5, retryCountRef.current) + Math.random() * 500,
        15000
      );
      retryCountRef.current += 1;

      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        connectStream();
      }, delay);
    };

    const handleEvent = (type: string, data: any) => {
      lastEventTimeRef.current = Date.now();

      if (type === "fsm_transition") {
        setOperations((prev) => {
          const idx = prev.findIndex((o) => o.id === data.operationId);
          if (idx >= 0) {
            const updated = [...prev];
            updated[idx] = {
              ...updated[idx],
              state: data.toState || data.state,
              error: data.error !== undefined ? data.error : updated[idx].error,
              evidence: data.record?.evidence || updated[idx].evidence,
              updatedAt: data.timestamp || new Date().toISOString(),
            };
            return updated;
          }
          if (data.record) {
            return [data.record, ...prev];
          }
          return [data, ...prev];
        });
      } else if (type === "ledger_block") {
        const blockPayload: LedgerBlockPayload = {
          sequence: data.sequence ?? data.block?.sequence ?? 0,
          hash: data.hash ?? data.block?.hash,
          previousHash: data.previousHash ?? data.block?.previousHash,
          type: data.payloadType ?? data.block?.type ?? "EVENT",
          timestamp: data.timestamp ?? data.block?.timestamp ?? new Date().toISOString(),
          payload: data.block?.payload ?? {},
          signature: data.signature,
          signerPublicKey: data.signerPublicKey,
        };

        setLatestBlock(blockPayload);
        setLedgerEntries((prev) => {
          if (prev.some((b) => b.sequence === blockPayload.sequence)) return prev;
          return [...prev, blockPayload];
        });
      } else if (type === "governance_update") {
        if (data.status === "pending") {
          const newApproval: ApprovalItem = {
            id: data.approvalId,
            operationId: data.operationId,
            actionName: data.actionName,
            requester: data.requester || { id: "unknown", name: "Agent", roles: [] },
            amount: data.amount,
            resourceId: data.resourceId,
            reason: data.reason,
            status: "pending",
            createdAt: data.timestamp || new Date().toISOString(),
          };
          setPendingApprovals((prev) => {
            if (prev.some((a) => a.id === newApproval.id || a.operationId === newApproval.operationId)) {
              return prev;
            }
            return [...prev, newApproval];
          });
        } else if (
          data.status === "approved" ||
          data.status === "rejected" ||
          data.status === "timed_out"
        ) {
          setPendingApprovals((prev) =>
            prev.filter(
              (a) => a.id !== data.approvalId && a.operationId !== data.operationId
            )
          );
        }
      } else if (type === "capacity_update") {
        setResources((prev) => {
          const exists = prev.some((r) => r.id === data.resourceId);
          let updated: Resource[];
          if (exists) {
            updated = prev.map((r) =>
              r.id === data.resourceId
                ? {
                    ...r,
                    totalCapacity: data.totalCapacity,
                    availableCapacity: data.availableCapacity,
                    reservedCapacity: data.reservedCapacity,
                    updatedAt: data.timestamp || new Date().toISOString(),
                  }
                : r
            );
          } else {
            const newRes: Resource = {
              id: data.resourceId,
              companyId: data.companyId || "default",
              name: data.resourceName || data.resourceId,
              type: (data.category as any) || (data.type as any) || "currency",
              unit: data.unit || "unit",
              totalCapacity: data.totalCapacity,
              availableCapacity: data.availableCapacity,
              reservedCapacity: data.reservedCapacity,
              updatedAt: data.timestamp || new Date().toISOString(),
            };
            updated = [...prev, newRes];
          }
          setInvariantHealth(calculateInvariantHealth(updated));
          return updated;
        });
      } else if (type === "heartbeat") {
        setLastPing(data.timestamp || new Date().toISOString());
      } else if (type === "telemetry_ingested") {
        const item: TelemetryStreamItem = {
          companyId: data.companyId || "default",
          connectorId: data.connectorId || "unknown",
          connectorName: data.connectorName || data.connectorId || "Telemetry Feed",
          protocol: data.protocol || "telemetry_stream",
          payloadHash: data.payloadHash || "",
          merkleRoot: data.merkleRoot,
          packetCount: data.packetCount || 1,
          timestamp: data.timestamp || new Date().toISOString(),
          verified: Boolean(data.verified),
          metadata: data.metadata,
        };
        setLatestTelemetry(item);
        setTelemetryPackets((prev) => [item, ...prev.slice(0, 49)]);
      } else if (type === "presence_update") {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("econara:presence_update", { detail: data }));
        }
      } else if (type === "occ_contention") {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("econara:occ_contention", { detail: data }));
        }
      }
    };

    es.onmessage = (e) => {
      try {
        const parsed = JSON.parse(e.data);
        if (parsed.type) handleEvent(parsed.type, parsed);
      } catch {
        // Ignore unparseable
      }
    };

    const eventNames = [
      "connected",
      "fsm_transition",
      "ledger_block",
      "governance_update",
      "capacity_update",
      "heartbeat",
      "telemetry_ingested",
      "presence_update",
      "occ_contention",
    ];

    for (const name of eventNames) {
      es.addEventListener(name, (e: any) => {
        try {
          const parsed = JSON.parse(e.data);
          handleEvent(name, parsed);
        } catch {
          // Ignore
        }
      });
    }
  }, [fetchSnapshot, calculateInvariantHealth, activeCompanyId, companyQuery, operator]);

  // Keep-alive watchdog (45s timeout detection)
  useEffect(() => {
    setResources([]);
    setOperations([]);
    setPendingApprovals([]);
    setLedgerEntries([]);
    setLatestBlock(null);
    setLatestTelemetry(null);
    setTelemetryPackets([]);
    setInvariantHealth(calculateInvariantHealth([]));
    connectStream();

    const watchdog = setInterval(() => {
      if (statusRef.current === "connected" && Date.now() - lastEventTimeRef.current > 45000) {
        console.warn("SSE stream watchdog timeout — initiating reconnect");
        connectStream();
      }
    }, 10000);

    return () => {
      clearInterval(watchdog);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };
  }, [connectStream, calculateInvariantHealth]);

  // Interactive human governance submit action
  const submitApprovalAction = async (
    approvalId: string,
    action: "approve" | "reject",
    reason?: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      // Optimistic removal for instant responsiveness
      setPendingApprovals((prev) =>
        prev.filter((a) => a.id !== approvalId && a.operationId !== approvalId)
      );

      const res = await fetch("/api/runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          approvalId,
          companyId: activeCompanyId,
          reason,
        }),
      });

      const data = await res.json();
      if (data.success) {
        return { success: true };
      } else {
        // If rejected by server, refresh snapshot to re-sync
        fetchSnapshot();
        return { success: false, error: data.error };
      }
    } catch (err: any) {
      fetchSnapshot();
      return { success: false, error: err.message || "Failed to submit approval action" };
    }
  };

  return (
    <RuntimeStreamContext.Provider
      value={{
        status,
        lastPing,
        pendingApprovals,
        ledgerEntries,
        resources,
        operations,
        latestBlock,
        invariantHealth,
        latestTelemetry,
        telemetryPackets,
        reconnect: connectStream,
        submitApprovalAction,
      }}
    >
      {children}
    </RuntimeStreamContext.Provider>
  );
}

export function useRuntimeStream(): RuntimeStreamContextValue {
  const ctx = useContext(RuntimeStreamContext);
  if (!ctx) {
    return {
      status: "connected",
      lastPing: null,
      pendingApprovals: [],
      ledgerEntries: [],
      resources: [],
      operations: [],
      latestBlock: null,
      invariantHealth: { isConserved: true, maxDelta: 0, resourceCount: 0, lastVerifiedAt: new Date().toISOString() },
      latestTelemetry: null,
      telemetryPackets: [],
      reconnect: () => {},
      submitApprovalAction: async () => ({ success: true }),
    };
  }
  return ctx;
}
