"use client";

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from "react";

export const PRIMARY_RAIL_WIDTH = 56;
export const PRIMARY_EXPANDED_WIDTH = 284;

const SIDEBAR_COLLAPSED_STORAGE_KEY = "econara_sidebar_panel_collapsed";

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

const NOOP = () => {};

export function NavigationLayoutProvider({ children }: { children: ReactNode }) {
  const [searchShortcut, setSearchShortcut] = useState("Ctrl+K");
  const [secondaryCount, setSecondaryCount] = useState(0);
  const [isPrimaryCollapsed, setPrimaryCollapsed] = useState(false);

  const togglePrimarySidebar = useCallback(() => {
    setPrimaryCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const updatePrimaryCollapsed = useCallback((collapsed: boolean) => {
    setPrimaryCollapsed(collapsed);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(collapsed));
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    setSearchShortcut(/Mac|iPhone|iPad|iPod/i.test(navigator.platform) ? "⌘K" : "Ctrl+K");
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      if (saved === "true" || saved === "false") {
        setPrimaryCollapsed(saved === "true");
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const hasSecondarySidebar = secondaryCount > 0;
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
        isSecondaryCollapsed: false,
        primaryWidth: isPrimaryCollapsed ? PRIMARY_RAIL_WIDTH : PRIMARY_EXPANDED_WIDTH,
        searchShortcut,
        togglePrimarySidebar,
        toggleSecondarySidebar: NOOP,
        setPrimaryCollapsed: updatePrimaryCollapsed,
        setSecondaryCollapsed: NOOP,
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
