"use client";

import { Suspense, type ReactNode } from "react";
import Sidebar from "./Sidebar";
import Navbar from "./Navbar";
import { ThemeProvider } from "./ThemeProvider";
import CommandPalette from "./CommandPalette";
import { RuntimeStreamProvider } from "@/context/RuntimeStreamContext";
import { CapBACAuthProvider } from "@/context/CapBACAuthContext";
import { HierarchyProvider } from "@/context/HierarchyContext";
import { NavigationLayoutProvider, useNavigationLayout } from "@/context/NavigationLayoutContext";

function AppShell({ children }: { children: ReactNode }) {
  const { primaryWidth } = useNavigationLayout();

  return (
    <div
      className="app-layout"
      style={{ "--sidebar-width": `${primaryWidth}px` } as React.CSSProperties}
    >
      <Suspense fallback={<aside className="sidebar" />}>
        <Sidebar />
      </Suspense>
      <div className="app-main">
        <Suspense fallback={<header style={{ height: "52px" }} />}>
          <Navbar />
        </Suspense>
        <main className="app-content" style={{ padding: "28px 32px", minHeight: "calc(100vh - 52px)" }}>
          <Suspense fallback={null}>
            {children}
          </Suspense>
        </main>
      </div>
      <CommandPalette />
    </div>
  );
}

export default function ClientShell({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <CapBACAuthProvider>
        <Suspense fallback={null}>
          <HierarchyProvider>
            <NavigationLayoutProvider>
              <RuntimeStreamProvider>
                <AppShell>{children}</AppShell>
              </RuntimeStreamProvider>
            </NavigationLayoutProvider>
          </HierarchyProvider>
        </Suspense>
      </CapBACAuthProvider>
    </ThemeProvider>
  );
}
