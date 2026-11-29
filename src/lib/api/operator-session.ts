export const OPERATOR_ACTOR_ID = "actor:root:admin";
export const OPERATOR_COOKIE = "econara_operator";
export const OPERATOR_SESSION_SECONDS = 8 * 60 * 60;

const encoder = new TextEncoder();

export function getOperatorKey(): string | undefined {
  const key = process.env.ECONARA_OPERATOR_KEY;
  return key && /^[A-Za-z0-9_-]{43,128}$/.test(key) ? key : undefined;
}

async function signature(key: string, payload: string) {
  const signingKey = await crypto.subtle.importKey(
    "raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]
  );
  return { signingKey, payload: encoder.encode(payload) };
}

export async function verifyOperatorKey(candidate: string, key: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(candidate)) return false;
  const message = "econara:operator:credential";
  const correct = await signature(key, message);
  const supplied = await signature(candidate, message);
  const proof = await crypto.subtle.sign("HMAC", supplied.signingKey, supplied.payload);
  return crypto.subtle.verify("HMAC", correct.signingKey, proof, correct.payload);
}

export async function createOperatorSession(key: string): Promise<string> {
  const expiry = Math.floor(Date.now() / 1000) + OPERATOR_SESSION_SECONDS;
  const token = await signature(key, `econara:operator:session:${expiry}`);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", token.signingKey, token.payload));
  return `${expiry}.${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export async function verifyOperatorSession(value: string, key: string): Promise<boolean> {
  const match = /^(\d{1,12})\.([a-f0-9]{64})$/.exec(value);
  if (!match || Number(match[1]) <= Date.now() / 1000) return false;
  const token = await signature(key, `econara:operator:session:${match[1]}`);
  const proof = Uint8Array.from(match[2].match(/../g)!, (byte) => Number.parseInt(byte, 16));
  return crypto.subtle.verify("HMAC", token.signingKey, proof, token.payload);
}


export function requestOrigin(request: Request): string | undefined {
  const origin = request.headers.get("origin");
  if (!origin) return;
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !["http:", "https:"].includes(parsed.protocol)) return;
    const configured = process.env.ECONARA_PUBLIC_ORIGIN;
    if (configured) return origin === configured ? origin : undefined;
    const host = request.headers.get("host");
    return host && parsed.host === host ? origin : undefined;
  } catch {
    return undefined;
  }
}
