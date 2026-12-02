"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Compass, Pin, PinOff } from "lucide-react";
import { useConsoleQuery } from "@/hooks/use-console-query";
import type { WorkPlace, WorkPlaces } from "@/lib/core/workplace-types";
import type { HierarchyScope } from "@/lib/hierarchy/types";

function endpoint(companyId: string) {
  return "/api/core/workplace?" + new URLSearchParams({ companyId });
}

async function save(url: string, action: "visit" | "pin" | "unpin", place?: WorkPlace, signal?: AbortSignal) {
  const response = await fetch(url, { method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, place }) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not save this view.");
  return data as WorkPlaces;
}

export function StartingViewButton({ scope, view }: { scope: HierarchyScope; view: string }) {
  const search = useSearchParams();
  const url = endpoint(scope.companyId);
  const app = search.get("app") || undefined;
  const folder = view === "files" ? search.get("folder") || undefined : undefined;
  const file = view === "files" ? search.get("file") || undefined : undefined;
  const [result, setResult] = useState<{ signature: string; pinned: boolean }>();
  const revision = useRef(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const place: WorkPlace = { workspaceId: scope.workspaceId!, projectId: scope.projectId, view, app, folder, file };
  const signature = JSON.stringify(place);
  const isPinned = result?.signature === signature && result.pinned;
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    async function visit() {
      if (document.visibilityState !== "visible") return;
      const check = ++revision.current;
      try {
        const data = await save(url, "visit", JSON.parse(signature), controller.signal);
        if (check === revision.current && !controller.signal.aborted) setResult({ signature, pinned: JSON.stringify(data.start?.place) === signature });
      } catch { /* Navigation remains available if saving the recent view fails. */ }
    }
    void visit();
    document.addEventListener("visibilitychange", visit);
    return () => { controller.abort(); document.removeEventListener("visibilitychange", visit); };
  }, [url, signature]);
  async function toggle() {
    ++revision.current;
    setSaving(true);
    setError("");
    try {
      const data = await save(url, isPinned ? "unpin" : "pin", isPinned ? undefined : place);
      setResult({ signature, pinned: JSON.stringify(data.start?.place) === signature });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update your starting view."); }
    finally { setSaving(false); }
  }
  return <div>
    <button type="button" className="workplace-button" aria-pressed={isPinned} disabled={saving}
      title={isPinned ? "Return to overview at sign-in" : "Open this view when you sign in"} onClick={toggle}>
      {isPinned ? <PinOff size={15} /> : <Pin size={15} />} {isPinned ? "Starting view" : "Set starting view"}
    </button>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function ResumeWork({ companyId, canCreate, hasWorkspaces }: { companyId: string; canCreate: boolean; hasWorkspaces: boolean }) {
  const { data, error } = useConsoleQuery<WorkPlaces>(endpoint(companyId));
  const search = useSearchParams();
  const router = useRouter();
  const opening = search.get("start") === "1";
  useEffect(() => {
    if (opening && (data || error)) router.replace(data?.start?.href ?? "/overview", { scroll: false });
  }, [opening, data, error, router]);
  if (!data) return error ? <p role="alert">{error}</p> : null;
  const dest = data.recent ?? data.start;
  if (!dest) {
    return (
      <Link className="ui-resume-strip" href={hasWorkspaces || canCreate ? "/workspaces" : "/projects"}>
        <span className="ui-resume-left">
          <span className="ui-resume-icon"><Compass size={15} aria-hidden /></span>
          <span className="ui-resume-text">
            <span className="ui-resume-title">{hasWorkspaces ? "Open a workspace" : canCreate ? "Set up your workspace" : "Browse projects"}</span>
          </span>
        </span>
        <ArrowRight size={16} aria-hidden />
      </Link>
    );
  }
  return (
    <Link className="ui-resume-strip" href={dest.href}>
      <span className="ui-resume-left">
        <span className="ui-resume-icon"><Compass size={15} aria-hidden /></span>
        <span className="ui-resume-text">
          <span className="ui-resume-kicker">Continue working</span>
          <span className="ui-resume-title">{dest.title}</span>
          <span className="ui-resume-scope">· {dest.section}</span>
        </span>
      </span>
      <ArrowRight size={16} aria-hidden />
    </Link>
  );
}
