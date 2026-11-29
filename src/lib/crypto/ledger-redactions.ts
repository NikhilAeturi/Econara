import { hashCanonical } from "./hasher";
import { verifySignature } from "./keys";
import type { LedgerEntry } from "./ledger";
import type { HierarchyScope } from "../hierarchy/types";
import { scopeContains } from "../hierarchy/state-paths";

export const restrictedAuditRecordType = "CORE_RESTRICTED_AUDIT_RECORD";
export const payloadRedactionType = "CORE_PAYLOAD_REDACTED";
export const redactionMarker = "[REDACTED_GDPR_ARTICLE_17]";

const legacyType = "SUPPLIER_INVOICE_PROCESSED";
const legacyFields = ["iban", "ibanReference", "taxId", "passportNumber", "email"];

export interface RedactionTarget {
  sequence: number;
  originalPayloadHash: string;
  redactedPayloadHash: string;
  redactedFieldPaths: string[];
}

export interface PayloadRedaction {
  version: 1;
  companyId: string;
  actorId: string;
  scope: HierarchyScope;
  redactedAt: string;
  reason: "expiry" | "manual";
  targets: RedactionTarget[];
}

export interface SignedPayloadRedaction {
  event: PayloadRedaction;
  publicKey: string;
  signature: string;
}

function allowedFields(type: string): string[] {
  if (type === restrictedAuditRecordType) return ["details", "privateNonce"];
  return type === legacyType ? legacyFields : [];
}

/** Keeps restricted payload fields out of general audit and runtime views. */
export function omitRestrictedAuditDetails(entry: LedgerEntry): LedgerEntry {
  if (entry.type === "CORE_SCOPE_CATCHUP_CURSOR") return { ...entry, payload: {} };
  const fields = entry.type === "CORE_HANDOFF_CREATED" ? ["nextStep", "digest", "idempotencyKey"] : allowedFields(entry.type);
  if (!fields.length) return entry;
  const payload = { ...entry.payload };
  for (const field of fields) delete payload[field];
  return { ...entry, payload };
}

export function redactionScope(entry: LedgerEntry, companyId: string): HierarchyScope {
  return entry.type === restrictedAuditRecordType
    ? entry.payload.scope as HierarchyScope
    : { level: "company", companyId };
}

export function sanitiseRetainedPayload(entry: LedgerEntry): { entry: LedgerEntry; target: RedactionTarget } | undefined {
  const redactedFieldPaths = allowedFields(entry.type).filter((field) => {
    const value = entry.payload[field];
    return typeof value === "string" && value.length > 0 && value !== redactionMarker;
  });
  if (!redactedFieldPaths.length) return;
  const payload = { ...entry.payload };
  for (const field of redactedFieldPaths) payload[field] = redactionMarker;
  return {
    entry: { ...entry, payload },
    target: { sequence: entry.sequence, originalPayloadHash: entry.payloadHash, redactedPayloadHash: hashCanonical(payload), redactedFieldPaths },
  };
}

export function validatePayloadRedactions(entries: readonly LedgerEntry[], trustedPublicKey?: string) {
  const approved = new Map<number, string>();
  for (const entry of entries) {
    if (entry.type !== payloadRedactionType) continue;
    try {
      const { event, publicKey, signature } = entry.payload as unknown as SignedPayloadRedaction;
      if (event.version !== 1 || event.redactedAt !== entry.timestamp ||
          event.scope.companyId !== event.companyId || !event.actorId ||
          (event.reason !== "manual" && event.reason !== "expiry") ||
          (trustedPublicKey !== undefined && publicKey !== trustedPublicKey) ||
          !Array.isArray(event.targets) || !event.targets.length ||
          !verifySignature(event, signature, publicKey)) return { approved, invalidAt: entry.sequence };

      for (const target of event.targets) {
        const replaced = entries[target.sequence];
        if (!Number.isSafeInteger(target.sequence) || target.sequence <= 0 || target.sequence >= entry.sequence ||
            !replaced || approved.has(target.sequence) || replaced.payloadHash !== target.originalPayloadHash ||
            !scopeContains(event.scope, redactionScope(replaced, event.companyId)) ||
            hashCanonical(replaced.payload) !== target.redactedPayloadHash ||
            !Array.isArray(target.redactedFieldPaths) || !target.redactedFieldPaths.length ||
            new Set(target.redactedFieldPaths).size !== target.redactedFieldPaths.length ||
            target.redactedFieldPaths.some((field) => !allowedFields(replaced.type).includes(field) ||
              replaced.payload[field] !== redactionMarker)) return { approved, invalidAt: entry.sequence };
        approved.set(target.sequence, target.redactedPayloadHash);
      }
    } catch {
      return { approved, invalidAt: entry.sequence };
    }
  }
  return { approved, invalidAt: undefined };
}
