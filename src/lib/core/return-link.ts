// Only restore known work views. Never put credentials or arbitrary redirect inputs in a sign-in URL.
export function returnToWork(value: string | null): string | undefined {
  if (!value || value.length > 2000 || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return;
  let url: URL;
  try { url = new URL(value, "https://workspace.invalid"); } catch { return; }
  if (url.origin !== "https://workspace.invalid") return;
  const scoped = /^\/(workspaces|projects)\/[A-Za-z0-9_-]+$/.test(url.pathname);
  const area = ["/files", "/inbox", "/operations", "/automations", "/commitments", "/applications", "/my-work"].includes(url.pathname);
  if (!scoped && !area) return;
  const params = new URLSearchParams();
  for (const key of ["companyId", "workspaceId", "projectId", "tab", "channel", "app", "folder", "file", "action", "version", "handoffId",
    "operationId", "workflowId", "contractId", "commitmentId", "operation", "run", "focus", "view", "filter"]) {
    const candidate = url.searchParams.get(key);
    if (candidate && /^[a-zA-Z0-9_:-]{1,160}$/.test(candidate)) params.set(key, candidate);
  }
  if (!scoped && !params.size) return;
  return url.pathname + (params.size ? "?" + params : "");
}
