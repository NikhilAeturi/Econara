import type { HierarchyScope } from "../hierarchy/types";

export interface ScopeCatchUpItem {
  id: string;
  timestamp: string;
  scope: HierarchyScope;
  title: string;
  subject: string;
  detail: string;
  source: "operation" | "workflow" | "file" | "commitment";
  sourceId: string;
  folderId?: string;
}

export interface ScopeCatchUpPage {
  since: string | null;
  items: ScopeCatchUpItem[];
  hasMore: boolean;
}

export type ScopeCatchUpCommand = { action: "start" } | { action: "mark_reviewed"; ids: string[] };
