import { randomBytes, randomUUID } from "node:crypto";
import type { LedgerEntry } from "../crypto/ledger";
import { payloadRedactionType, redactionMarker, restrictedAuditRecordType, type SignedPayloadRedaction } from "../crypto/ledger-redactions";
import { scopeContains } from "../hierarchy/state-paths";
import type { HierarchyScope } from "../hierarchy/types";
import type { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { CoreError } from "./authority";

export const retentionCategories = ["case_context", "contact_information"] as const;
export type RetentionCategory = typeof retentionCategories[number];
export const maximumRetentionDays = 365;

interface RestrictedRecord {
  scope: HierarchyScope;
  recordId: string;
  actorId: string;
  classification: "RESTRICTED_PII";
  category: RetentionCategory;
  retentionDays?: number;
  expiresAt: string;
  details: string;
  privateNonce?: string;
}

export interface RestrictedRecordSummary {
  scope: HierarchyScope;
  recordId: string;
  actorId: string;
  category: RetentionCategory;
  recordedAt: string;
  expiresAt: string;
  redactedAt: string | null;
  redactedBy: string | null;
  reason: "expiry" | "manual" | null;
}

type RecordEntry = LedgerEntry & { payload: RestrictedRecord & Record<string, unknown> };

const toEntries = (entries: readonly LedgerEntry[]) => entries.filter(
  (entry): entry is RecordEntry => entry.type === restrictedAuditRecordType,
);
const recordTypes = { types: [restrictedAuditRecordType] };

export class RestrictedAuditRetention {
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(private readonly runtime: ManagedCompanyRuntime) {}

  public async create(scope: HierarchyScope, actorId: string, category: RetentionCategory, details: string, retentionDays: number, recordId: string = randomUUID()) {
    const existing = toEntries(this.runtime.ledger.getEntries(recordTypes)).find(({ payload }) => payload.recordId === recordId);
    if (existing) {
      if (existing.payload.actorId !== actorId || !scopeContains(scope, existing.payload.scope) ||
          scope.level !== existing.payload.scope.level || existing.payload.category !== category ||
          existing.payload.details !== details || existing.payload.retentionDays !== retentionDays) {
        throw new CoreError("This record ID has already been used.", 409);
      }
      await this.runtime.ledger.whenDurable();
      return this.summary(existing, undefined);
    }
    const payload: RestrictedRecord = {
      scope, actorId, category, details, retentionDays, classification: "RESTRICTED_PII", recordId,
      privateNonce: randomBytes(32).toString("hex"),
      expiresAt: new Date(Date.now() + retentionDays * 86_400_000).toISOString(),
    };
    const entry = await this.runtime.ledger.appendDurable(restrictedAuditRecordType, { ...payload });
    this.scheduleNext();
    return this.summary(entry as RecordEntry, undefined);
  }

  public list(scope: HierarchyScope, rollup: boolean, page: number) {
    const ledger = this.runtime.ledger.getEntries({ types: [restrictedAuditRecordType, payloadRedactionType] });
    const authorizations = new Map<number, SignedPayloadRedaction["event"]>();
    for (const { type, payload } of ledger) {
      if (type !== payloadRedactionType) continue;
      const { event } = payload as unknown as SignedPayloadRedaction;
      for (const { sequence } of event.targets) authorizations.set(sequence, event);
    }
    const visible = toEntries(ledger).filter(({ payload }) => scopeContains(scope, payload.scope) &&
      (rollup || scope.level === payload.scope.level));
    return {
      records: visible.reverse().slice((page - 1) * 50, page * 50)
        .map((entry) => this.summary(entry, authorizations.get(entry.sequence))),
      total: visible.length,
    };
  }

  public async reveal(scope: HierarchyScope, recordId: string, actorId: string) {
    const entry = this.requireRecord(scope, recordId);
    if (entry.payload.details === redactionMarker || Date.parse(entry.payload.expiresAt) <= Date.now()) {
      throw new CoreError("The private details have expired or been erased.", 410);
    }
    await this.runtime.ledger.appendDurable("CORE_RESTRICTED_AUDIT_RECORD_ACCESSED", {
      scope: entry.payload.scope, actorId, recordId,
    });
    const current = this.runtime.ledger.getEntry(entry.sequence);
    if (!current || current.payload.details === redactionMarker || Date.parse(entry.payload.expiresAt) <= Date.now()) {
      throw new CoreError("The private details have expired or been erased.", 410);
    }
    return entry.payload.details;
  }

  public async erase(scope: HierarchyScope, recordId: string, actorId: string) {
    const entry = this.requireRecord(scope, recordId);
    await this.redact([entry.sequence], entry.payload.scope, actorId, "manual");
    this.scheduleNext();
  }

  public async enforceExpiry() {
    const now = Date.now();
    const due = toEntries(this.runtime.ledger.getEntries(recordTypes)).filter(({ payload }) =>
      payload.details !== redactionMarker && Date.parse(payload.expiresAt) <= now);
    const companyId = this.runtime.companyId;
    await this.redact(due.map(({ sequence }) => sequence), { level: "company", companyId }, "system:retention", "expiry");
    this.scheduleNext();
  }

  public stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async redact(sequences: number[], scope: HierarchyScope, actorId: string, reason: "expiry" | "manual") {
    if (!sequences.length) return;
    await this.runtime.ledger.redactPayloads(sequences, { companyId: scope.companyId, scope, actorId, reason }, this.runtime.keyPair);
  }

  private summary(entry: RecordEntry, event: SignedPayloadRedaction["event"] | undefined): RestrictedRecordSummary {
    const { scope, recordId, actorId, category, expiresAt } = entry.payload;
    return {
      scope, recordId, actorId, category, recordedAt: entry.timestamp, expiresAt,
      redactedAt: event?.redactedAt ?? null, redactedBy: event?.actorId ?? null, reason: event?.reason ?? null,
    };
  }

  private requireRecord(scope: HierarchyScope, recordId: string): RecordEntry {
    const entry = toEntries(this.runtime.ledger.getEntries(recordTypes)).find(({ payload }) =>
      payload.recordId === recordId && scopeContains(scope, payload.scope));
    if (!entry) throw new CoreError("Private note not found.", 404);
    return entry;
  }

  private scheduleNext() {
    clearTimeout(this.timer);
    if (this.stopped || !this.runtime.getStorage()) return;
    let earliest = Infinity;
    for (const { payload } of toEntries(this.runtime.ledger.getEntries(recordTypes))) {
      if (payload.details !== redactionMarker) earliest = Math.min(earliest, Date.parse(payload.expiresAt));
    }
    if (!Number.isFinite(earliest)) return;
    this.timer = setTimeout(() => void this.enforceExpiry().catch((error) => {
      console.error("Restricted audit retention could not run.", { companyId: this.runtime.companyId, error });
    }), Math.max(1, Math.min(earliest - Date.now(), 2_147_483_647)));
    this.timer.unref();
  }
}
