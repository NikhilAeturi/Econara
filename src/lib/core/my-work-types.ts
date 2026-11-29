import type { HierarchyScope } from "../hierarchy/types";

export type MyWorkKind = "approval" | "recovery" | "handoff" | "commitment" | "reservation";

export interface MyWorkItem {
  id: string;
  kind: MyWorkKind;
  scope: HierarchyScope;
  title: string;
  action: string;
  href: string;
  createdAt: string;
  dueAt?: string;
  detail?: string;
}

export interface MyWorkPageData {
  items: MyWorkItem[];
  total: number;
  page: number;
  limit: number;
}
