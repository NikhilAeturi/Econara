import fs from "node:fs";
import path from "node:path";

export type MemoryCategory = "decision" | "lesson" | "preference" | "practice" | "hypothesis";
export type EpistemicKind = "observation" | "conclusion";
export type MemoryReviewStatus = "proposed" | "accepted" | "disputed" | "superseded";
export type ContributorKind = "human" | "agent" | "system";

export interface MemoryEvidenceItem {
  id: string;
  label: string;
  sourceType: "operation" | "ledger" | "document" | "resource" | "manual";
  ref: string;
}

export interface MemoryRelatedObject {
  id: string;
  label: string;
  kind: string;
}

export interface InstitutionalMemoryEntry {
  id: string;
  companyId: string;
  /** What the company learned or decided */
  statement: string;
  /** Supporting summary or rationale */
  summary: string;
  category: MemoryCategory;
  /**
   * Epistemic distinction grounded in arXiv:2607.01988 & arXiv:2609.33013:
   * - observation: measured episodic outcome (M^ep)
   * - conclusion: semantic interpretation or rule requiring evidence (M^sem)
   */
  epistemicKind: EpistemicKind;
  /** Supporting data, documents, or operational record pointers (SEEM Reverse Provenance, arXiv:2601.07159) */
  evidence: MemoryEvidenceItem[];
  /** Where and under which conditions this memory applies */
  context: string;
  contributor: {
    id: string;
    name: string;
    kind: ContributorKind;
  };
  /** Governed consolidation lifecycle (arXiv:2609.33013): proposed memories never auto-promote */
  reviewStatus: MemoryReviewStatus;
  /** Validity & staleness tracking */
  validity: {
    validFrom: string;
    reviewBy?: string;
    expiresAt?: string;
  };
  relatedObjects: MemoryRelatedObject[];
  supersededById?: string;
  createdAt: string;
  updatedAt: string;
}

function getStorageFile(companyId: string): string {
  const safeId = companyId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const dir = path.resolve(process.cwd(), ".econara-data");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, `institutional-memory-${safeId}.json`);
}

export function listMemories(companyId: string): InstitutionalMemoryEntry[] {
  const file = getStorageFile(companyId);
  if (!fs.existsSync(file)) return [];
  try {
    const raw = fs.readFileSync(file, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveMemories(companyId: string, entries: InstitutionalMemoryEntry[]): void {
  const file = getStorageFile(companyId);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), "utf-8");
  fs.renameSync(tmp, file);
}

export function createMemory(
  companyId: string,
  input: Omit<InstitutionalMemoryEntry, "id" | "companyId" | "createdAt" | "updatedAt">
): InstitutionalMemoryEntry {
  const entries = listMemories(companyId);
  const now = new Date().toISOString();
  const entry: InstitutionalMemoryEntry = {
    ...input,
    id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    companyId,
    // Enforce governed consolidation: conclusions without explicit acceptance start as proposed
    reviewStatus: input.reviewStatus || "proposed",
    createdAt: now,
    updatedAt: now,
  };
  saveMemories(companyId, [entry, ...entries]);
  return entry;
}

export function updateMemoryStatus(
  companyId: string,
  memoryId: string,
  reviewStatus: MemoryReviewStatus,
  supersededById?: string
): InstitutionalMemoryEntry | null {
  const entries = listMemories(companyId);
  let updated: InstitutionalMemoryEntry | null = null;
  const next = entries.map((m) => {
    if (m.id !== memoryId) return m;
    updated = {
      ...m,
      reviewStatus,
      supersededById: supersededById || m.supersededById,
      updatedAt: new Date().toISOString(),
    };
    return updated;
  });
  if (updated) {
    saveMemories(companyId, next);
  }
  return updated;
}

export function isMemoryStale(entry: InstitutionalMemoryEntry): boolean {
  const now = Date.now();
  if (entry.validity.expiresAt) {
    const exp = new Date(entry.validity.expiresAt).getTime();
    if (!Number.isNaN(exp) && exp < now) return true;
  }
  if (entry.validity.reviewBy) {
    const rev = new Date(entry.validity.reviewBy).getTime();
    if (!Number.isNaN(rev) && rev < now) return true;
  }
  return false;
}

/**
 * Proposes candidate institutional memories from real runtime operations, ledger blocks,
 * and resource states. Candidates are strictly created as "proposed" and never auto-promoted
 * to authoritative knowledge without human governance review (arXiv:2609.33013).
 */
export function proposeMemoriesFromRuntime(params: {
  companyId: string;
  operations: Array<{ id: string; capability?: string; action?: string; status?: string; timestamp?: string; createdAt?: string }>;
  resources: Array<{ id: string; name: string; type: string; unit: string; availableCapacity: number; totalCapacity: number; reservedCapacity: number }>;
}): InstitutionalMemoryEntry[] {
  const existing = listMemories(params.companyId);
  const existingRefs = new Set(existing.flatMap((m) => m.evidence.map((e) => e.ref)));
  const created: InstitutionalMemoryEntry[] = [];
  const now = new Date().toISOString();
  const reviewBy = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  // 1. Propose observations from compensated/failed/rejected operations
  for (const op of params.operations) {
    if (!["compensated", "failed", "rejected"].includes(op.status || "")) continue;
    if (existingRefs.has(op.id)) continue;

    const capLabel = op.capability || op.action || "operation";
    const entry = createMemory(params.companyId, {
      statement: `Execution anomaly observed in ${capLabel} (${op.status})`,
      summary: `Operation ${op.id} ended in "${op.status}" state. Review preconditions and Saga rollback conditions before re-running.`,
      category: "lesson",
      epistemicKind: "observation",
      evidence: [
        {
          id: `ev-${op.id}`,
          label: `Operation ${op.id} (${op.status})`,
          sourceType: "operation",
          ref: op.id,
        },
      ],
      context: `Capability: ${capLabel}`,
      contributor: {
        id: "system:memory-consolidator",
        name: "Kernel Consolidation Observer",
        kind: "system",
      },
      reviewStatus: "proposed",
      validity: {
        validFrom: now,
        reviewBy,
      },
      relatedObjects: [
        { id: capLabel, label: capLabel, kind: "Workflow" },
      ],
    });
    created.push(entry);
    existingRefs.add(op.id);
  }

  // 2. Propose capacity observations for constrained resources (<20% available)
  for (const res of params.resources) {
    if (res.totalCapacity <= 0) continue;
    const ratio = res.availableCapacity / res.totalCapacity;
    const refKey = `low-cap:${res.id}`;
    if (ratio >= 0.2 || existingRefs.has(refKey)) continue;

    const pct = Math.round(ratio * 100);
    const entry = createMemory(params.companyId, {
      statement: `${res.name} operating near capacity limit (${pct}% available)`,
      summary: `Measured available capacity is ${res.availableCapacity.toLocaleString()} of ${res.totalCapacity.toLocaleString()} ${res.unit} (${res.reservedCapacity.toLocaleString()} reserved).`,
      category: "hypothesis",
      epistemicKind: "observation",
      evidence: [
        {
          id: `ev-${res.id}`,
          label: `Resource ${res.name} live capacity`,
          sourceType: "resource",
          ref: refKey,
        },
      ],
      context: `Resource type: ${res.type} · Unit: ${res.unit}`,
      contributor: {
        id: "system:memory-consolidator",
        name: "Kernel Consolidation Observer",
        kind: "system",
      },
      reviewStatus: "proposed",
      validity: {
        validFrom: now,
        reviewBy,
      },
      relatedObjects: [
        { id: res.id, label: res.name, kind: "Resource" },
      ],
    });
    created.push(entry);
    existingRefs.add(refKey);
  }

  return created;
}
