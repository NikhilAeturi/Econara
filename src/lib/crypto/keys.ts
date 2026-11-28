import * as crypto from "node:crypto";
import { canonicalJson } from "./hasher";

export type KeyFormat = "hex" | "pem";

export interface KeyPair {
  publicKey: string;
  privateKey: string;
}

export interface KeyPairOptions {
  format?: KeyFormat;
}

// Ed25519 ASN.1 DER prefixes
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");          // 12 bytes
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex"); // 16 bytes

/**
 * Imports any supported private key representation:
 * PEM, 32-byte raw hex seed, 48-byte PKCS#8 DER hex, or 64-byte secret key hex (seed + pubkey).
 */
export function importPrivateKey(key: string): crypto.KeyObject {
  if (typeof key !== "string") {
    throw new TypeError("Private key must be a string");
  }
  const trimmed = key.trim();
  if (trimmed.includes("-----BEGIN PRIVATE KEY-----")) {
    return crypto.createPrivateKey(trimmed);
  }

  if (!/^[0-9a-fA-F]+$/.test(trimmed) || trimmed.length % 2 !== 0) {
    throw new Error("Invalid private key hex");
  }

  const buf = Buffer.from(trimmed, "hex");
  if ((trimmed.length === 64 && buf.length === 32) || (trimmed.length === 128 && buf.length === 64)) {
    const seed = buf.subarray(0, 32);
    return crypto.createPrivateKey({
      key: Buffer.concat([PKCS8_PREFIX, seed]),
      format: "der",
      type: "pkcs8",
    });
  }
  if (trimmed.length === 96 && buf.length === 48) {
    return crypto.createPrivateKey({
      key: buf,
      format: "der",
      type: "pkcs8",
    });
  }

  throw new Error(`Invalid private key length (${buf.length} bytes). Expected 32-byte raw hex, 48-byte PKCS8 DER hex, or PEM.`);
}

/**
 * Imports any supported public key representation:
 * PEM, 32-byte raw hex, or 44-byte SPKI DER hex.
 */
export function importPublicKey(key: string): crypto.KeyObject {
  if (typeof key !== "string") {
    throw new TypeError("Public key must be a string");
  }
  const trimmed = key.trim();
  if (trimmed.includes("-----BEGIN PUBLIC KEY-----")) {
    return crypto.createPublicKey(trimmed);
  }

  if (!/^[0-9a-fA-F]+$/.test(trimmed) || trimmed.length % 2 !== 0) {
    throw new Error("Invalid public key hex");
  }

  const buf = Buffer.from(trimmed, "hex");
  if (trimmed.length === 64 && buf.length === 32) {
    return crypto.createPublicKey({
      key: Buffer.concat([SPKI_PREFIX, buf]),
      format: "der",
      type: "spki",
    });
  }
  if (trimmed.length === 88 && buf.length === 44) {
    return crypto.createPublicKey({
      key: buf,
      format: "der",
      type: "spki",
    });
  }

  throw new Error(`Invalid public key length (${buf.length} bytes). Expected 32-byte raw hex, 44-byte SPKI DER hex, or PEM.`);
}

/**
 * Generates an Ed25519 asymmetric cryptographic keypair.
 * Defaults to 64-character raw hex strings (interoperable across network and ledger).
 */
export function generateKeyPair(options?: KeyPairOptions): KeyPair {
  const format = options?.format ?? "hex";
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");

  if (format === "pem") {
    return {
      publicKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
      privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
  }

  const derPub = publicKey.export({ type: "spki", format: "der" });
  const derPriv = privateKey.export({ type: "pkcs8", format: "der" });
  return {
    publicKey: derPub.subarray(12).toString("hex"),
    privateKey: derPriv.subarray(16).toString("hex"),
  };
}

/**
 * Derives the corresponding Ed25519 public key from a private key.
 */
export function derivePublicKey(privateKey: string, format: KeyFormat = "hex"): string {
  const privObj = importPrivateKey(privateKey);
  const pubObj = crypto.createPublicKey(privObj);
  if (format === "pem") {
    return pubObj.export({ type: "spki", format: "pem" }).toString();
  }
  const der = pubObj.export({ type: "spki", format: "der" });
  return der.subarray(12).toString("hex");
}

/**
 * Normalizes payload into binary buffer.
 */
function getPayloadBytes(payload: unknown): Buffer {
  if (Buffer.isBuffer(payload)) return payload;
  if (typeof payload === "string") return Buffer.from(payload, "utf8");
  return Buffer.from(canonicalJson(payload), "utf8");
}

/**
 * Signs payload using Ed25519 private key.
 * If payload is an object, it is canonically serialized before signing.
 * Returns 128-character hex signature (64 bytes).
 */
export function signPayload(payload: unknown, privateKey: string): string {
  const privObj = importPrivateKey(privateKey);
  const data = getPayloadBytes(payload);
  const signature = crypto.sign(null, data, privObj);
  return signature.toString("hex");
}

/**
 * Verifies an Ed25519 signature over a payload using the public key.
 * Returns true if valid, false if invalid or malformed.
 */
export function verifySignature(payload: unknown, signature: string, publicKey: string): boolean {
  try {
    if (typeof signature !== "string" || typeof publicKey !== "string") {
      return false;
    }
    const trimmedSig = signature.trim();
    if (!/^[0-9a-fA-F]{128}$/.test(trimmedSig)) {
      return false;
    }
    const pubObj = importPublicKey(publicKey);
    const data = getPayloadBytes(payload);
    const sigBuffer = Buffer.from(trimmedSig, "hex");
    if (sigBuffer.length !== 64) {
      return false;
    }
    return crypto.verify(null, data, pubObj, sigBuffer);
  } catch {
    return false;
  }
}

/**
 * Converts raw hex public key to SPKI PEM string.
 */
export function publicKeyToPem(hexKey: string): string {
  const pubObj = importPublicKey(hexKey);
  return pubObj.export({ type: "spki", format: "pem" }).toString();
}

/**
 * Converts raw hex private key to PKCS#8 PEM string.
 */
export function privateKeyToPem(hexKey: string): string {
  const privObj = importPrivateKey(hexKey);
  return privObj.export({ type: "pkcs8", format: "pem" }).toString();
}

/**
 * Converts PEM or DER public key to 64-char raw hex.
 */
export function publicKeyToHex(pemOrDerKey: string): string {
  const pubObj = importPublicKey(pemOrDerKey);
  const der = pubObj.export({ type: "spki", format: "der" });
  return der.subarray(12).toString("hex");
}

/**
 * Converts PEM or DER private key to 64-char raw hex seed.
 */
export function privateKeyToHex(pemOrDerKey: string): string {
  const privObj = importPrivateKey(pemOrDerKey);
  const der = privObj.export({ type: "pkcs8", format: "der" });
  return der.subarray(16).toString("hex");
}
