"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { RoleGraph } from "@/lib/identity/role-graph";
import type { CapBACAuthorityToken } from "@/lib/identity/types";
import type { Principal } from "@/lib/core/authority";

export interface CapBACActor {
  id: string;
  name: string;
  roles: string[];
  email?: string;
}

type NavigationToken = Pick<CapBACAuthorityToken, "subjectActorId" | "validUntil" | "actionPattern"> &
  Partial<CapBACAuthorityToken>;

const empty = { id: "", name: "", roles: [] } as CapBACActor;
const CapBACAuthContext = createContext({
  activeActor: empty,
  activeToken: null as NavigationToken | null,
  presetActors: [] as CapBACActor[],
  operator: false,
  pending: true,
  checkPermission: (_action: string, _roles?: string[]): boolean => false,
});

export function CapBACAuthProvider({
  children, initialActor, initialToken = null,
}: { children?: ReactNode; initialActor?: CapBACActor; initialToken?: NavigationToken | null }) {
  const [session, setSession] = useState<Principal>();
  const [pending, setPending] = useState(!initialActor);
  useEffect(() => {
    if (initialActor) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/session", { signal: controller.signal });
        if (response.status === 401) window.location.replace("/sign-in");
        if (response.ok) setSession((await response.json()).actor);
      } catch {
        // Dependent requests report runtime connectivity errors.
      } finally {
        if (!controller.signal.aborted) setPending(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [initialActor]);

  const activeActor = initialActor ?? (session
    ? { id: session.actorId, name: session.name, roles: session.operator ? ["*"] : session.roles }
    : empty);
  function checkPermission(action: string, requiredRoles?: string[]) {
    return Boolean(activeActor.id) && (activeActor.roles.includes("*") ||
      Boolean(initialToken?.subjectActorId === activeActor.id &&
        (!initialToken.validFrom || Date.parse(initialToken.validFrom) <= Date.now()) && Date.now() < Date.parse(initialToken.validUntil) &&
        RoleGraph.matchesAction(initialToken.actionPattern, action)) ||
      (!requiredRoles?.length || requiredRoles.some((role) =>
        activeActor.roles.some((assigned) => RoleGraph.matchesAction(assigned, role)))));
  }

  return (
    <CapBACAuthContext.Provider value={{
      activeActor, activeToken: initialToken, presetActors: activeActor.id ? [activeActor] : [],
      operator: session?.operator ?? initialActor?.roles.includes("*") ?? false, pending, checkPermission,
    }}>
      {children}
    </CapBACAuthContext.Provider>
  );
}

export function useCapBACAuth() {
  return useContext(CapBACAuthContext);
}
