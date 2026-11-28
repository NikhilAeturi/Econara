import { createHash } from "node:crypto";

/**
 * Deterministically serializes any JavaScript value into canonical JSON per RFC 8785 principles.
 * 
 * - Object keys are sorted lexicographically by Unicode code point.
 * - Arrays preserve element ordering.
 * - Undefined, functions, and symbols are omitted in objects and converted to null in arrays.
 * - Objects implementing .toJSON() (e.g. Date) are normalized before serialization.
 * - Numbers are serialized cleanly (NaN and ±Infinity become null).
 * - Circular references throw TypeError. Shared nodes in a DAG serialize without error.
 */
export function canonicalJson(data: unknown, seen: WeakSet<object> = new WeakSet()): string {
  if (data === undefined) return "";
  if (data === null) return "null";
  if (typeof data === "boolean") return data ? "true" : "false";
  if (typeof data === "number") {
    if (Number.isNaN(data) || !Number.isFinite(data)) return "null";
    return JSON.stringify(data);
  }
  if (typeof data === "string") return JSON.stringify(data);
  if (typeof data === "bigint") return data.toString();
  if (typeof data === "symbol" || typeof data === "function") return "";

  if (typeof data === "object") {
    // Handle custom toJSON implementations (including Date)
    if (typeof (data as any).toJSON === "function") {
      return canonicalJson((data as any).toJSON(), seen);
    }

    if (seen.has(data)) {
      throw new TypeError("Converting circular structure to JSON");
    }
    seen.add(data);

    try {
      if (Array.isArray(data)) {
        const items = Array.from(data).map((item) => {
          const s = canonicalJson(item, seen);
          return s === "" ? "null" : s;
        });
        return `[${items.join(",")}]`;
      }

      const keys = Object.keys(data).sort();
      const entries: string[] = [];

      for (const key of keys) {
        const val = (data as Record<string, unknown>)[key];
        if (val === undefined || typeof val === "function" || typeof val === "symbol") {
          continue;
        }
        const serializedVal = canonicalJson(val, seen);
        if (serializedVal !== "") {
          entries.push(`${JSON.stringify(key)}:${serializedVal}`);
        }
      }

      return `{${entries.join(",")}}`;
    } finally {
      seen.delete(data);
    }
  }

  return "";
}

/**
 * Returns SHA-256 hex digest of the canonical JSON string.
 */
export function hashCanonical(data: unknown): string {
  const canonical = canonicalJson(data);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Returns SHA-256 hex digest of raw string or binary buffer.
 */
export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
