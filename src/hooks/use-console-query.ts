"use client";

import { useCallback, useEffect, useState } from "react";

export function useConsoleQuery<T>(url?: string, refreshInterval?: number) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string }>();

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!url) return;
    try {
      const response = await fetch(url, { signal });
      const value = await response.json();
      if (!response.ok) throw new Error(typeof value.error === "string" ? value.error : "Request failed.");
      if (!signal?.aborted) setState({ url, data: value });
    } catch (error) {
      if (!signal?.aborted) setState({ url, error: error instanceof Error ? error.message : "Request failed." });
    }
  }, [url]);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    if (!url || !refreshInterval) return () => controller.abort();
    let updating = false;
    async function refreshVisible() {
      if (updating || document.visibilityState !== "visible") return;
      updating = true;
      await refresh(controller.signal);
      updating = false;
    }
    const timer = setInterval(() => void refreshVisible(), refreshInterval);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
      controller.abort();
    };
  }, [refresh, refreshInterval, url]);

  const current = state?.url === url ? state : undefined;
  return { data: current?.data, error: current?.error, loading: !current && Boolean(url), refresh };
}
