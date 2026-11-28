"use client";

import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import type { CapBACAuthorityToken } from "@/lib/identity/types";
import { RoleGraph } from "@/lib/identity/role-graph";

export interface CapBACActor {
  id: string;
  name: string;
  roles: string[];
  email?: string;
  avatar?: string;
}

export const PRESET_ACTORS: CapBACActor[] = [
  {
    id: "actor:root:admin",
    name: "Econara Admin",
    roles: ["*"],
    email: "admin@econara.io",
  },
  {
    id: "actor:human:elena_v",
    name: "Elena Vance (Board)",
    roles: ["role:executive:board_member", "role:admin"],
    email: "elena@econara.io",
  },
  {
    id: "actor:human:alex_r",
    name: "Alex Rivera (Finance)",
    roles: ["role:finance:treasury_director", "role:finance:settlement_clerk"],
    email: "alex@econara.io",
  },
  {
    id: "actor:human:dev_marcus",
    name: "Marcus Chen (BYOC Dev)",
    roles: ["role:developer"],
    email: "marcus@econara.io",
  },
  {
    id: "actor:human:viewer_sam",
    name: "Samira Khan (Viewer)",
    roles: ["role:logistics:viewer"],
    email: "samira@econara.io",
  },
];

export interface CapBACAuthContextValue {
  activeActor: CapBACActor;
  activeToken: any | null;
  presetActors: CapBACActor[];
  setActor: (actor: CapBACActor) => void;
  setToken: (token: any | null) => void;
  switchActorById: (actorId: string) => void;
  checkPermission: (actionName: string, requiredRoles?: string[]) => boolean;
}

const CapBACAuthContext = createContext<CapBACAuthContextValue | undefined>(undefined);

export function CapBACAuthProvider({
  children,
  initialActor,
  initialToken,
}: {
  children?: ReactNode;
  initialActor?: CapBACActor;
  initialToken?: any | null;
}) {
  const [activeActor, setActiveActor] = useState<CapBACActor>(initialActor || PRESET_ACTORS[0]);
  const [activeToken, setActiveToken] = useState<any | null>(initialToken || null);

  // Restore active actor from localStorage if available in browser
  useEffect(() => {
    try {
      const savedActorId = localStorage.getItem("econara_active_actor_id");
      if (savedActorId) {
        const found = PRESET_ACTORS.find((a) => a.id === savedActorId);
        if (found) {
          setActiveActor(found);
        }
      }
    } catch {
      // Storage unavailable or SSR
    }
  }, []);

  const switchActorById = (actorId: string) => {
    const found = PRESET_ACTORS.find((a) => a.id === actorId);
    if (found) {
      setActiveActor(found);
      try {
        localStorage.setItem("econara_active_actor_id", found.id);
      } catch {
        // Ignore
      }
    }
  };

  const handleSetActor = (actor: CapBACActor) => {
    setActiveActor(actor);
    try {
      localStorage.setItem("econara_active_actor_id", actor.id);
    } catch {
      // Ignore
    }
  };

  const checkPermission = (actionName: string, requiredRoles?: string[]): boolean => {
    // 1. Root wildcard bypass
    if (activeActor.roles.includes("*")) {
      return true;
    }

    // 2. Token-level action pattern matching
    if (activeToken) {
      const now = Date.now();
      const subjectValid = !activeToken.subjectActorId || activeToken.subjectActorId === activeActor.id;
      const validFromOk = !activeToken.validFrom || new Date(activeToken.validFrom).getTime() <= now;
      const validUntilOk = !activeToken.validUntil || new Date(activeToken.validUntil).getTime() > now;
      const isTokenValid = subjectValid && validFromOk && validUntilOk;

      if (isTokenValid && RoleGraph.matchesAction(activeToken.actionPattern || "", actionName)) {
        return true;
      }
    }

    // 3. Role-based matching
    if (requiredRoles && requiredRoles.length > 0) {
      for (const requiredRole of requiredRoles) {
        if (activeActor.roles.includes(requiredRole)) {
          return true;
        }
        // Check wildcard role matching (e.g. role:admin matches admin or vice versa)
        for (const actorRole of activeActor.roles) {
          if (actorRole === "*" || actorRole === requiredRole) {
            return true;
          }
          if (actorRole.endsWith(":*")) {
            const prefix = actorRole.slice(0, -2);
            if (requiredRole === prefix || requiredRole.startsWith(`${prefix}:`)) {
              return true;
            }
          }
        }
      }
      return false;
    }

    // Default: public within scope if no specific requirements
    return true;
  };

  return (
    <CapBACAuthContext.Provider
      value={{
        activeActor,
        activeToken,
        presetActors: PRESET_ACTORS,
        setActor: handleSetActor,
        setToken: setActiveToken,
        switchActorById,
        checkPermission,
      }}
    >
      {children}
    </CapBACAuthContext.Provider>
  );
}

export function useCapBACAuth(): CapBACAuthContextValue {
  const context = useContext(CapBACAuthContext);
  if (!context) {
    // Safe default fallback for SSR or unit tests rendered outside provider
    return {
      activeActor: PRESET_ACTORS[0],
      activeToken: null,
      presetActors: PRESET_ACTORS,
      setActor: () => {},
      setToken: () => {},
      switchActorById: () => {},
      checkPermission: () => true,
    };
  }
  return context;
}
