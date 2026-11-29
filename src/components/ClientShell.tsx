"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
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
  const pathname = usePathname();
  const query = useSearchParams();
  const [mobileNavigation, setMobileNavigation] = useState(false);

  useEffect(() => setMobileNavigation(false), [pathname, query]);
  useEffect(() => {
    if (!mobileNavigation) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileNavigation(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileNavigation]);

  return (
    <div
      className="app-layout"
      data-mobile-navigation={mobileNavigation ? "open" : "closed"}
      style={{ "--sidebar-width": `${primaryWidth}px` } as React.CSSProperties}
    >
      <Suspense fallback={<aside className="sidebar" />}>
        <Sidebar />
      </Suspense>
      {mobileNavigation && <button className="mobile-nav-backdrop" type="button" aria-label="Close navigation" onClick={() => setMobileNavigation(false)} />}
      <div className="app-main">
        <Suspense fallback={<header style={{ height: "52px" }} />}>
          <Navbar mobileNavigation={mobileNavigation} onToggleNavigation={() => setMobileNavigation(!mobileNavigation)} />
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
  const pathname = usePathname();
  if (pathname === "/sign-in") return <ThemeProvider>{children}</ThemeProvider>;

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
