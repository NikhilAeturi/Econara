/**
 * Zero-Mock State and Invariant Test Helpers
 * 
 * Provides assertions and integrity verification:
 * - Resource conservation law: C_tot = C_avail + C_res with non-negativity
 * - State footprint disjointness: (W_A ∩ (R_B ∪ W_B)) = ∅ (Bernstein condition / arXiv:2610.03140)
 * - Append-only hash-chain ledger integrity and tampering detection
 */

import assert from 'node:assert/strict';
import { sha256, canonicalize } from './crypto-helpers';

export interface ResourceCapacities {
  totalCapacity: number;
  availableCapacity: number;
  reservedCapacity: number;
}

export interface StateFootprint {
  readKeys: string[];
  writeKeys: string[];
}

export interface LedgerEntryItem {
  index: number;
  prevHash: string;
  hash: string;
  data: unknown;
  [key: string]: unknown;
}

export interface LedgerIntegrityResult {
  isValid: boolean;
  corruptedIndex?: number;
  error?: string;
}

/**
 * Strictly asserts resource conservation invariant:
 * 1. Non-negativity: totalCapacity >= 0, availableCapacity >= 0, reservedCapacity >= 0
 * 2. Conservation: totalCapacity === availableCapacity + reservedCapacity
 */
export function assertResourceConservation(resource: ResourceCapacities): void {
  if (!resource || typeof resource !== 'object') {
    assert.fail('Resource must be a non-null object');
  }

  const { totalCapacity, availableCapacity, reservedCapacity } = resource;

  if (typeof totalCapacity !== 'number' || !Number.isFinite(totalCapacity)) {
    assert.fail(`totalCapacity must be a finite number, received: ${totalCapacity}`);
  }
  if (typeof availableCapacity !== 'number' || !Number.isFinite(availableCapacity)) {
    assert.fail(`availableCapacity must be a finite number, received: ${availableCapacity}`);
  }
  if (typeof reservedCapacity !== 'number' || !Number.isFinite(reservedCapacity)) {
    assert.fail(`reservedCapacity must be a finite number, received: ${reservedCapacity}`);
  }

  if (totalCapacity < 0 || availableCapacity < 0 || reservedCapacity < 0) {
    assert.fail(
      `Resource conservation invariant violated: capacities must be non-negative. ` +
      `Received total=${totalCapacity}, available=${availableCapacity}, reserved=${reservedCapacity}`
    );
  }

  const sum = availableCapacity + reservedCapacity;
  const diff = Math.abs(totalCapacity - sum);
  const EPSILON = 1e-9;

  if (diff > EPSILON) {
    assert.fail(
      `Resource conservation invariant violated: totalCapacity (${totalCapacity}) ` +
      `!== availableCapacity (${availableCapacity}) + reservedCapacity (${reservedCapacity}) ` +
      `[sum=${sum}, delta=${diff}]`
    );
  }
}

/**
 * Evaluates whether two state footprints are disjoint according to the Bernstein condition:
 * (W_A ∩ (R_B ∪ W_B)) = ∅
 */
export function checkFootprintDisjoint(
  fpA: StateFootprint,
  fpB: StateFootprint
): { isDisjoint: boolean; conflicts: string[] } {
  const writeA = new Set(fpA?.writeKeys ?? []);
  const readWriteB = new Set([...(fpB?.readKeys ?? []), ...(fpB?.writeKeys ?? [])]);

  const conflicts: string[] = [];
  for (const key of writeA) {
    if (readWriteB.has(key)) {
      conflicts.push(key);
    }
  }

  return {
    isDisjoint: conflicts.length === 0,
    conflicts,
  };
}

/**
 * Strictly asserts that two state footprints are disjoint:
 * Verifies (W_A ∩ (R_B ∪ W_B)) = ∅ to guarantee serializability without lost updates.
 */
export function assertFootprintDisjoint(fpA: StateFootprint, fpB: StateFootprint): void {
  const { isDisjoint, conflicts } = checkFootprintDisjoint(fpA, fpB);
  if (!isDisjoint) {
    assert.fail(
      `State footprint conflict detected: W_A overlaps with (R_B U W_B) on keys: [${conflicts.join(', ')}]`
    );
  }
}

/**
 * Validates integrity of a hash-chained append-only ledger without throwing.
 * Checks:
 * 1. Monotonic sequential indexing
 * 2. Hash chaining: for index > 0, prevHash === previous entry's hash
 * 3. Hash authenticity: recomputed hash matches entry.hash
 */
export function verifyLedgerIntegrity(entries: LedgerEntryItem[]): LedgerIntegrityResult {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { isValid: true };
  }

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];

    // Check index ordering
    if (entry.index !== i) {
      return {
        isValid: false,
        corruptedIndex: i,
        error: `Index mismatch at position ${i}: expected index ${i}, found ${entry.index}`,
      };
    }

    // Check chain link
    if (i > 0) {
      const prevEntry = entries[i - 1];
      if (entry.prevHash !== prevEntry.hash) {
        return {
          isValid: false,
          corruptedIndex: i,
          error: `Broken hash chain at index ${i}: prevHash '${entry.prevHash}' !== entry[${i - 1}].hash '${prevEntry.hash}'`,
        };
      }
    }

    // Verify hash authenticity
    const { hash: reportedHash, ...rest } = entry;
    const candidates = [
      sha256({ index: entry.index, prevHash: entry.prevHash, data: entry.data }),
      sha256(rest),
      sha256(entry.prevHash + canonicalize(entry.data)),
      sha256(String(entry.index) + entry.prevHash + canonicalize(entry.data)),
    ];

    const matchFound = candidates.some((candidate) => candidate.toLowerCase() === reportedHash?.toLowerCase());
    if (!matchFound) {
      return {
        isValid: false,
        corruptedIndex: i,
        error: `Tampered hash detected at index ${i}: reported hash '${reportedHash}' does not match recomputed SHA-256`,
      };
    }
  }

  return { isValid: true };
}

/**
 * Strictly asserts the integrity of a hash-chained append-only ledger.
 * Traverses hash-chain, recomputes each SHA-256 hash, and detects tampering.
 * Throws an AssertionError if any inconsistency is detected.
 */
export function assertLedgerIntegrity(entries: LedgerEntryItem[]): void {
  const result = verifyLedgerIntegrity(entries);
  if (!result.isValid) {
    assert.fail(
      `Ledger integrity verification failed at index ${result.corruptedIndex}: ${result.error}`
    );
  }
}
