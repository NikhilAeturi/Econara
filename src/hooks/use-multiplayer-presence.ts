"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import type {
  ActorPresence,
  OCCContentionEvent,
  PresenceEvent,
} from "@/lib/multiplayer/types";
import type { HierarchyScope } from "@/lib/hierarchy/types";

export interface UseMultiplayerPresenceOptions {
  scope: HierarchyScope;
  actorId?: string;
  actorName?: string;
  actorType?: "human" | "agent" | "system";
  activeChannelId?: string;
  roles?: string[];
  heartbeatIntervalMs?: number;
}

export function useMultiplayerPresence({
  scope,
  actorId: propActorId,
  actorName: propActorName,
  actorType = "human",
  activeChannelId,
  roles = ["operator"],
  heartbeatIntervalMs = 15_000,
}: UseMultiplayerPresenceOptions) {
  const [collaborators, setCollaborators] = useState<ActorPresence[]>([]);
  const [latestContention, setLatestContention] = useState<OCCContentionEvent | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);

  // Extract primitive scope keys to avoid re-triggering effects on new object references
  const companyId = scope?.companyId || "company-atlas";
  const workspaceId = scope?.workspaceId || "";
  const projectId = scope?.projectId || "";

  // Stabilize roles key
  const rolesKey = (roles || ["operator"]).slice().sort().join(",");

  // Generate or retrieve stable local actorId in browser
  const [actorId] = useState<string>(() => {
    if (propActorId) return propActorId;
    if (typeof window !== "undefined") {
      const stored = window.localStorage.getItem("econara_actor_id");
      if (stored) return stored;
      const gen = `human-${Math.random().toString(36).slice(2, 8)}`;
      window.localStorage.setItem("econara_actor_id", gen);
      return gen;
    }
    return "operator-local";
  });

  // Store mutable options in a ref so heartbeat loop references are stable
  const optionsRef = useRef({
    companyId,
    workspaceId,
    projectId,
    propActorName,
    actorType,
    activeChannelId,
    roles,
  });

  useEffect(() => {
    optionsRef.current = {
      companyId,
      workspaceId,
      projectId,
      propActorName,
      actorType,
      activeChannelId,
      roles,
    };
  }, [companyId, workspaceId, projectId, propActorName, actorType, activeChannelId, rolesKey]);

  // Fetch current presence roster from API (depends only on primitive IDs)
  const fetchRoster = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        companyId,
      });
      if (workspaceId) params.set("workspaceId", workspaceId);
      if (projectId) params.set("projectId", projectId);

      const res = await fetch(`/api/presence?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data.roster) {
          setCollaborators(data.roster);
        }
      }
    } catch {
      // Ignore network errors on polling
    } finally {
      setIsLoading(false);
    }
  }, [companyId, workspaceId, projectId]);

  // Send periodic heartbeat to register presence (stable reference via actorId)
  const sendHeartbeat = useCallback(async () => {
    try {
      const current = optionsRef.current;
      await fetch("/api/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actorId,
          name: current.propActorName || `Operator (${actorId.slice(-4)})`,
          actorType: current.actorType,
          status: "online",
          scope: {
            companyId: current.companyId,
            workspaceId: current.workspaceId || undefined,
            projectId: current.projectId || undefined,
          },
          activeChannelId: current.activeChannelId,
          roles: current.roles,
        }),
      });
    } catch {
      // Ignore heartbeat failure
    }
  }, [actorId]);

  // Effect: Heartbeat loop and initial roster fetch
  // Only re-runs when scope primitives or actorId change
  useEffect(() => {
    let isCancelled = false;

    sendHeartbeat();
    fetchRoster();

    const intervalTimer = setInterval(() => {
      if (!isCancelled) {
        sendHeartbeat();
        fetchRoster();
      }
    }, heartbeatIntervalMs);

    // Leave on unmount
    return () => {
      isCancelled = true;
      clearInterval(intervalTimer);
      try {
        if (typeof navigator !== "undefined" && navigator.sendBeacon) {
          navigator.sendBeacon(`/api/presence/${actorId}`);
        } else {
          fetch(`/api/presence/${actorId}`, { method: "POST", keepalive: true }).catch(() => {});
        }
      } catch {
        // Ignore unmount error
      }
    };
  }, [actorId, companyId, workspaceId, projectId, heartbeatIntervalMs, sendHeartbeat, fetchRoster]);

  // Effect: Listen to real-time presence and OCC events via window custom events (multiplexed from RuntimeStreamProvider)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePresence = (e: Event) => {
      try {
        const customEvt = e as CustomEvent<PresenceEvent>;
        const payload = customEvt.detail;
        if (!payload?.presence) return;

        setCollaborators((prev) => {
          const map = new Map(prev.map((c) => [c.actorId, c]));
          if (payload.presence.status === "offline") {
            map.delete(payload.presence.actorId);
          } else {
            map.set(payload.presence.actorId, payload.presence);
          }
          return Array.from(map.values());
        });
      } catch {
        // Ignore parse errors
      }
    };

    const handleContention = (e: Event) => {
      try {
        const customEvt = e as CustomEvent<OCCContentionEvent>;
        if (customEvt.detail) {
          setLatestContention(customEvt.detail);
        }
      } catch {
        // Ignore parse errors
      }
    };

    window.addEventListener("econara:presence_update", handlePresence);
    window.addEventListener("econara:occ_contention", handleContention);

    return () => {
      window.removeEventListener("econara:presence_update", handlePresence);
      window.removeEventListener("econara:occ_contention", handleContention);
    };
  }, []);

  const clearContention = useCallback(() => {
    setLatestContention(null);
  }, []);

  const activeInChannel = collaborators.filter(
    (c) => activeChannelId && c.activeChannelId === activeChannelId
  );

  return {
    collaborators,
    activeInChannel,
    latestContention,
    clearContention,
    isLoading,
    currentActorId: actorId,
  };
}
