import { FootprintConflictError } from "../kernel/errors";
import {
  StateFootprint,
  StateFootprintDelta,
  StateFootprintKeyVersion,
  ConflictCheckResult,
  OCCValidationResult,
} from "../kernel/types";

export type StateFootprintInput =
  | StateFootprint
  | {
      readKeys?: string[] | Set<string> | Iterable<string>;
      writeKeys?: string[] | Set<string> | Iterable<string>;
      readSet?:
        | Array<StateFootprintKeyVersion | string>
        | Map<string, unknown>
        | Set<string>
        | Iterable<StateFootprintKeyVersion | string>;
      writeSet?:
        | string[]
        | Set<string>
        | Map<string, unknown>
        | Iterable<string>;
      [key: string]: unknown;
    };

/**
 * Extracts string keys from an Array, Map, Set, or generic Iterable.
 */
function extractKeysFromCollection(col: unknown): string[] {
  if (!col) return [];
  if (Array.isArray(col)) {
    return col
      .map((item: any) => (typeof item === "string" ? item : item?.key))
      .filter((k): k is string => typeof k === "string" && k.length > 0);
  }
  if (col instanceof Map) {
    return Array.from(col.keys()).filter(
      (k): k is string => typeof k === "string" && k.length > 0
    );
  }
  if (col instanceof Set) {
    const keys: string[] = [];
    for (const item of col) {
      const k = typeof item === "string" ? item : (item as any)?.key;
      if (typeof k === "string" && k.length > 0) keys.push(k);
    }
    return keys;
  }
  if (typeof (col as any)[Symbol.iterator] === "function") {
    const keys: string[] = [];
    for (const item of col as Iterable<any>) {
      const k = typeof item === "string" ? item : item?.key;
      if (typeof k === "string" && k.length > 0) keys.push(k);
    }
    return keys;
  }
  return [];
}

/**
 * Normalizes input footprint into string arrays for read and write keys.
 * Accurately extracts keys from Map, Set, Array, and generic Iterables.
 */
export function extractKeys(input: StateFootprintInput): {
  readKeys: string[];
  writeKeys: string[];
} {
  if (!input || typeof input !== "object") {
    return { readKeys: [], writeKeys: [] };
  }

  let readKeys: string[] = [];
  if ((input as any).readKeys) {
    readKeys = extractKeysFromCollection((input as any).readKeys);
  } else if ((input as any).readSet) {
    readKeys = extractKeysFromCollection((input as any).readSet);
  }

  let writeKeys: string[] = [];
  if ((input as any).writeKeys) {
    writeKeys = extractKeysFromCollection((input as any).writeKeys);
  } else if ((input as any).writeSet) {
    writeKeys = extractKeysFromCollection((input as any).writeSet);
  }

  return { readKeys, writeKeys };
}

/**
 * Evaluates whether two state footprints are disjoint according to arXiv:2610.03140:
 * (W1 ∩ (R2 ∪ W2)) ∪ (W2 ∩ R1) = ∅
 * Read-Read overlap (R1 ∩ R2) is explicitly permitted.
 */
export function checkFootprintDisjoint(
  fpA: StateFootprintInput,
  fpB: StateFootprintInput
): ConflictCheckResult {
  const { readKeys: rA, writeKeys: wA } = extractKeys(fpA);
  const { readKeys: rB, writeKeys: wB } = extractKeys(fpB);

  const setWA = new Set(wA);
  const setWB = new Set(wB);
  const setRA = new Set(rA);
  const setRB = new Set(rB);

  const conflictsSet = new Set<string>();

  // 1. W_A ∩ R_B (RAW hazard: A writes, B reads)
  for (const k of setWA) {
    if (setRB.has(k)) conflictsSet.add(k);
  }

  // 2. W_A ∩ W_B (WAW hazard: A writes, B writes)
  for (const k of setWA) {
    if (setWB.has(k)) conflictsSet.add(k);
  }

  // 3. W_B ∩ R_A (WAR hazard: B writes, A reads)
  for (const k of setWB) {
    if (setRA.has(k)) conflictsSet.add(k);
  }

  const conflicts = Array.from(conflictsSet);
  return {
    isDisjoint: conflicts.length === 0,
    conflicts,
  };
}

/**
 * Asserts that two state footprints are disjoint.
 * Throws FootprintConflictError matching "/State footprint conflict detected/" on violation.
 */
export function assertFootprintDisjoint(
  fpA: StateFootprintInput,
  fpB: StateFootprintInput,
  opAId: string = "opA",
  opBId: string = "opB"
): void {
  const { isDisjoint, conflicts } = checkFootprintDisjoint(fpA, fpB);
  if (!isDisjoint) {
    const { readKeys: rB, writeKeys: wB } = extractKeys(fpB);
    throw new FootprintConflictError(
      `State footprint conflict detected: W_A overlaps with (R_B U W_B) on keys: [${conflicts.join(", ")}]`,
      {
        conflictingOperationId: opAId,
        currentOperationId: opBId,
        conflictingKeys: conflicts,
        readSet: rB,
        writeSet: wB,
      }
    );
  }
}

/**
 * StateFootprintTracker: tracks active transaction footprints, records reads/writes,
 * validates OCC, detects conflicts, and executes delta rollbacks.
 */
export class StateFootprintTracker {
  private activeOperations = new Map<
    string,
    {
      readSet: Map<string, string | number>;
      writeSet: Set<string>;
      deltas: Map<string, StateFootprintDelta>;
      timestamp: string;
    }
  >();

  private committedFootprints = new Map<string, StateFootprint>();

  public beginOperation(operationId: string): void {
    this.activeOperations.set(operationId, {
      readSet: new Map(),
      writeSet: new Set(),
      deltas: new Map(),
      timestamp: new Date().toISOString(),
    });
  }

  public recordRead(
    operationId: string,
    key: string,
    version: string | number
  ): void {
    let op = this.activeOperations.get(operationId);
    if (!op) {
      this.beginOperation(operationId);
      op = this.activeOperations.get(operationId)!;
    }
    if (!op.readSet.has(key)) {
      op.readSet.set(key, version);
    }
  }

  public recordWrite(
    operationId: string,
    key: string,
    delta: StateFootprintDelta
  ): void {
    let op = this.activeOperations.get(operationId);
    if (!op) {
      this.beginOperation(operationId);
      op = this.activeOperations.get(operationId)!;
    }
    op.writeSet.add(key);

    const existingDelta = op.deltas.get(key);
    if (existingDelta) {
      // Preserve original before value across multiple mutations in the same transaction
      op.deltas.set(key, { before: existingDelta.before, after: delta.after });
    } else {
      op.deltas.set(key, delta);
    }
  }

  public completeOperation(operationId: string): StateFootprint {
    const op = this.activeOperations.get(operationId);
    if (!op) {
      throw new Error(`Operation "${operationId}" not found in active footprints.`);
    }

    const readSet: StateFootprintKeyVersion[] = Array.from(
      op.readSet.entries()
    ).map(([key, version]) => ({ key, version }));

    const writeSet = Array.from(op.writeSet);
    const deltas: Record<string, StateFootprintDelta> = {};
    for (const [k, d] of op.deltas.entries()) {
      deltas[k] = d;
    }

    const footprint: StateFootprint = Object.freeze({
      operationId,
      readSet: Object.freeze(readSet) as any,
      writeSet: Object.freeze(writeSet) as any,
      deltas: Object.freeze(deltas) as any,
      timestamp: op.timestamp,
    });

    this.committedFootprints.set(operationId, footprint);
    this.activeOperations.delete(operationId);
    return footprint;
  }

  public abortOperation(operationId: string): void {
    this.activeOperations.delete(operationId);
  }

  public getFootprint(operationId: string): StateFootprint | undefined {
    return this.committedFootprints.get(operationId);
  }

  public detectConflict(opAId: string, opBId: string): boolean {
    const fpA = this.getFootprint(opAId) || this.activeOperations.get(opAId);
    const fpB = this.getFootprint(opBId) || this.activeOperations.get(opBId);
    if (!fpA || !fpB) return false;

    const res = checkFootprintDisjoint(fpA as any, fpB as any);
    return !res.isDisjoint;
  }

  public validateOCC(
    footprint: StateFootprint,
    getCurrentVersion: (key: string) => string | number | undefined
  ): OCCValidationResult {
    const staleKeys: string[] = [];

    for (const item of footprint.readSet) {
      const currentVer = getCurrentVersion(item.key);
      if (currentVer !== undefined && currentVer !== item.version) {
        staleKeys.push(item.key);
      }
    }

    return {
      isValid: staleKeys.length === 0,
      staleKeys,
      reason:
        staleKeys.length > 0
          ? `OCC conflict on keys: [${staleKeys.join(", ")}]`
          : undefined,
    };
  }

  public rollbackDeltas(
    footprint: StateFootprint,
    applyReversion: (key: string, value: unknown | null) => void
  ): void {
    const reverseWrites = [...footprint.writeSet].reverse();
    for (const key of reverseWrites) {
      const delta = footprint.deltas[key];
      if (delta) {
        applyReversion(key, delta.before);
      }
    }
  }
}
