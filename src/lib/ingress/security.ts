import { createHmac, timingSafeEqual } from "node:crypto";
import { verifySignature } from "../crypto/keys";

export interface ReplayVerificationOptions {
  timestampHeader?: string;
  nonceHeader?: string;
  toleranceSeconds?: number;
}

export class IngressSecurityVerifier {
  private static readonly seenNonces = new Map<string, number>(); // nonce -> expiresAt timestamp
  private static cleanupTimer: NodeJS.Timeout | null = null;

  /**
   * Verifies HMAC-SHA256 signature using timing-safe comparison.
   * Supports raw hex signatures and prefixed signatures (e.g., "sha256=<hex>").
   */
  public static verifyHMAC(
    rawBody: string | Buffer,
    signatureHeader: string,
    secret: string
  ): boolean {
    if (!signatureHeader || !secret) return false;

    // Normalize signature header: strip optional "sha256=" or "sha256:" prefix
    let cleanSig = signatureHeader.trim();
    if (cleanSig.toLowerCase().startsWith("sha256=")) {
      cleanSig = cleanSig.slice(7);
    } else if (cleanSig.toLowerCase().startsWith("sha256:")) {
      cleanSig = cleanSig.slice(7);
    }

    if (!/^[0-9a-fA-F]{64}$/.test(cleanSig)) {
      return false;
    }

    const expectedHmac = createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");

    const expectedBuffer = Buffer.from(expectedHmac, "hex");
    const actualBuffer = Buffer.from(cleanSig.toLowerCase(), "hex");

    if (expectedBuffer.length !== actualBuffer.length) {
      return false;
    }

    return timingSafeEqual(expectedBuffer, actualBuffer);
  }

  /**
   * Verifies an Ed25519 asymmetric signature over the payload.
   */
  public static verifyEd25519(
    payload: unknown,
    signatureHex: string,
    publicKeyHex: string
  ): boolean {
    if (!signatureHex || !publicKeyHex) return false;
    try {
      return verifySignature(payload, signatureHex, publicKeyHex);
    } catch {
      return false;
    }
  }

  /**
   * Verifies timestamp freshness and nonce uniqueness to prevent replay attacks.
   */
  public static verifyReplay(
    options: ReplayVerificationOptions
  ): { valid: boolean; reason?: string } {
    const { timestampHeader, nonceHeader, toleranceSeconds = 300 } = options;
    const now = Date.now();

    // 1. Timestamp Freshness Check
    if (timestampHeader) {
      const parsedTime = Number(timestampHeader) > 1e11
        ? Number(timestampHeader) // epoch ms
        : Number(timestampHeader) > 0
        ? Number(timestampHeader) * 1000 // epoch seconds
        : Date.parse(timestampHeader); // ISO string

      if (isNaN(parsedTime)) {
        return { valid: false, reason: "Malformed timestamp in request headers" };
      }

      const driftSeconds = Math.abs(now - parsedTime) / 1000;
      if (driftSeconds > toleranceSeconds) {
        return {
          valid: false,
          reason: `Request timestamp out of bounds (drift: ${driftSeconds.toFixed(1)}s > tolerance: ${toleranceSeconds}s)`,
        };
      }
    }

    // 2. Nonce Deduplication Check
    if (nonceHeader) {
      const cleanNonce = nonceHeader.trim();
      IngressSecurityVerifier.scheduleCleanup();

      if (IngressSecurityVerifier.seenNonces.has(cleanNonce)) {
        return { valid: false, reason: `Replay detected: nonce '${cleanNonce}' has already been processed` };
      }

      // Store nonce with expiration window
      const expiresAt = now + toleranceSeconds * 1000;
      IngressSecurityVerifier.seenNonces.set(cleanNonce, expiresAt);
    }

    return { valid: true };
  }

  /**
   * Cleans up expired nonces to prevent unbounded memory growth.
   */
  private static scheduleCleanup(): void {
    if (IngressSecurityVerifier.cleanupTimer) return;
    IngressSecurityVerifier.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [nonce, expiresAt] of IngressSecurityVerifier.seenNonces.entries()) {
        if (now > expiresAt) {
          IngressSecurityVerifier.seenNonces.delete(nonce);
        }
      }
      if (IngressSecurityVerifier.seenNonces.size === 0 && IngressSecurityVerifier.cleanupTimer) {
        clearInterval(IngressSecurityVerifier.cleanupTimer);
        IngressSecurityVerifier.cleanupTimer = null;
      }
    }, 60000);

    if (typeof IngressSecurityVerifier.cleanupTimer.unref === "function") {
      IngressSecurityVerifier.cleanupTimer.unref();
    }
  }

  /**
   * Clears nonce cache (primarily for test isolation).
   */
  public static clearNonceCache(): void {
    IngressSecurityVerifier.seenNonces.clear();
    if (IngressSecurityVerifier.cleanupTimer) {
      clearInterval(IngressSecurityVerifier.cleanupTimer);
      IngressSecurityVerifier.cleanupTimer = null;
    }
  }
}
