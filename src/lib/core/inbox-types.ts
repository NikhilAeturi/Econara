import type { HierarchyScope } from "../hierarchy/types";
import type { ResourceOperation } from "./resource-types";
import type { DeadlinePhase } from "./inbox-deadlines";

export type CoreInboxItem = {
  id: string;
  kind: "approval_requested" | "operation_updated";
  scope: HierarchyScope;
  operation: ResourceOperation & { canReview: boolean; canComplete: boolean; canWithdraw: boolean };
  createdAt: string;
  acknowledgedAt: string | null;
};

export interface CoreInboxPage {
  items: CoreInboxItem[];
  total: number;
  pending: number;
  unread: number;
}

type InboxAlert = {
  id: string;
  scope: HierarchyScope;
  title: string;
  createdAt: string;
  acknowledgedAt: string | null;
  resolved: boolean;
};

export type CoreInboxAlert =
  | (InboxAlert & { kind: DeadlinePhase; contractId: string; dueDate: string })
  | (InboxAlert & { kind: "metric_anomaly"; detail: string })
  | (InboxAlert & { kind: "approval_escalated"; operationId: string })
  | (InboxAlert & { kind: "recovery_escalated" | "workflow_failed" | "workflow_recovered"; workflowId: string; detail?: string });

export interface CoreInboxAlertPage {
  policy?: import("./inbox-policy").InboxPolicy; revision?: number;
  alerts: CoreInboxAlert[];
  total: number;
  unread: number;
}
