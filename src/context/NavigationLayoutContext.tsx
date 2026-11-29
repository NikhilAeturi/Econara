"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from "react";

type SidebarPref = "expanded" | "collapsed";

const STORAGE_KEYS = {
  primaryNormal: "econara_primary_sidebar_normal",
  primaryContextual: "econara_primary_sidebar_contextual",
  secondaryCollapsed: "econara_secondary_sidebar_collapsed",
} as const;

export const PRIMARY_EXPANDED_WIDTH = 260;
export const PRIMARY_COLLAPSED_WIDTH = 60;

export interface NavigationLayoutContextValue {
  hasSecondarySidebar: boolean;
  isPrimaryCollapsed: boolean;
  isSecondaryCollapsed: boolean;
  primaryWidth: number;
  searchShortcut: string;
  togglePrimarySidebar: () => void;
  toggleSecondarySidebar: () => void;
  setPrimaryCollapsed: (collapsed: boolean) => void;
  setSecondaryCollapsed: (collapsed: boolean) => void;
  registerSecondarySidebar: () => () => void;
}

const NavigationLayoutContext = createContext<NavigationLayoutContextValue | undefined>(undefined);

export function NavigationLayoutProvider({ children }: { children: ReactNode }) {
  const [searchShortcut, setSearchShortcut] = useState("Ctrl+K");
  const [secondaryCount, setSecondaryCount] = useState(0);
  const [primaryNormalPref, setPrimaryNormalPref] = useState<SidebarPref>("expanded");
  const [primaryContextualPref, setPrimaryContextualPref] = useState<SidebarPref>("collapsed");
  const [isSecondaryCollapsed, setIsSecondaryCollapsed] = useState(false);

  // Hydrate persisted user preferences on mount
  useEffect(() => {
    setSearchShortcut(/Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? "⌘K" : "Ctrl+K");
    try {
      const savedNormal = localStorage.getItem(STORAGE_KEYS.primaryNormal);
      if (savedNormal === "expanded" || savedNormal === "collapsed") {
        setPrimaryNormalPref(savedNormal);
      }

      const savedContextual = localStorage.getItem(STORAGE_KEYS.primaryContextual);
      if (savedContextual === "expanded" || savedContextual === "collapsed") {
        setPrimaryContextualPref(savedContextual);
      }

      const savedSecondary = localStorage.getItem(STORAGE_KEYS.secondaryCollapsed);
      if (savedSecondary === "true" || savedSecondary === "false") {
        setIsSecondaryCollapsed(savedSecondary === "true");
      }
    } catch {
      // localStorage unavailable
    }
  }, []);

  const hasSecondarySidebar = secondaryCount > 0;
  const isPrimaryCollapsed = hasSecondarySidebar
    ? primaryContextualPref === "collapsed"
    : primaryNormalPref === "collapsed";

  const primaryWidth = isPrimaryCollapsed ? PRIMARY_COLLAPSED_WIDTH : PRIMARY_EXPANDED_WIDTH;

  const setPrimaryCollapsed = useCallback(
    (collapsed: boolean) => {
      const nextPref: SidebarPref = collapsed ? "collapsed" : "expanded";
      if (hasSecondarySidebar) {
        setPrimaryContextualPref(nextPref);
        try {
          localStorage.setItem(STORAGE_KEYS.primaryContextual, nextPref);
        } catch {
          // ignore
        }
      } else {
        setPrimaryNormalPref(nextPref);
        try {
          localStorage.setItem(STORAGE_KEYS.primaryNormal, nextPref);
        } catch {
          // ignore
        }
      }
    },
    [hasSecondarySidebar]
  );

  const togglePrimarySidebar = useCallback(() => {
    setPrimaryCollapsed(!isPrimaryCollapsed);
  }, [isPrimaryCollapsed, setPrimaryCollapsed]);

  const setSecondaryCollapsed = useCallback((collapsed: boolean) => {
    setIsSecondaryCollapsed(collapsed);
    try {
      localStorage.setItem(STORAGE_KEYS.secondaryCollapsed, String(collapsed));
    } catch {
      // ignore
    }
  }, []);

  const toggleSecondarySidebar = useCallback(() => {
    setSecondaryCollapsed(!isSecondaryCollapsed);
  }, [isSecondaryCollapsed, setSecondaryCollapsed]);

  const activeRegistrationsRef = useRef(0);

  const registerSecondarySidebar = useCallback(() => {
    activeRegistrationsRef.current += 1;
    setSecondaryCount(activeRegistrationsRef.current);
    return () => {
      activeRegistrationsRef.current = Math.max(0, activeRegistrationsRef.current - 1);
      setSecondaryCount(activeRegistrationsRef.current);
    };
  }, []);

  return (
    <NavigationLayoutContext.Provider
      value={{
        hasSecondarySidebar,
        isPrimaryCollapsed,
        isSecondaryCollapsed,
        primaryWidth,
        searchShortcut,
        togglePrimarySidebar,
        toggleSecondarySidebar,
        setPrimaryCollapsed,
        setSecondaryCollapsed,
        registerSecondarySidebar,
      }}
    >
      {children}
    </NavigationLayoutContext.Provider>
  );
}

export function useNavigationLayout(): NavigationLayoutContextValue {
  const ctx = useContext(NavigationLayoutContext);
  if (!ctx) {
    throw new Error("useNavigationLayout must be used within a NavigationLayoutProvider");
  }
  return ctx;
}
