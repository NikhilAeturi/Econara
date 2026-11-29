import { getOperatorKey } from "./operator-session";

export const ACTOR_COOKIE = "econara_actor";
export const ACTOR_SESSION_SECONDS = 8 * 60 * 60;

const encoder = new TextEncoder();
const tenantPattern = "[A-Za-z0-9_-]{1,128}";
const idPattern = "[a-f0-9]{32}";
const accessKeyPattern = new RegExp(`^eca1\\.(${tenantPattern})\\.(${idPattern})\\.([A-Za-z0-9_-]{43})$`);
const invitationPattern = new RegExp(`^eci1\\.(${tenantPattern})\\.(${idPattern})\\.([A-Za-z0-9_-]{43})$`);
const sessionPattern = new RegExp(`^(ecs1\\.(${tenantPattern})\\.(${idPattern})\\.(\\d{1,12})\\.(${idPattern}))\\.([a-f0-9]{64})$`);

export interface ActorSession {
  companyId: string;
  credentialId: string;
  expiresAt: number;
  sessionId: string;
}

export function parseActorAccessKey(key: string) {
  const match = accessKeyPattern.exec(key);
  return match ? { companyId: match[1], credentialId: match[2], secret: match[3] } : undefined;
}

export function parseActorInvitation(value: string) {
  const match = invitationPattern.exec(value);
  return match ? { companyId: match[1], inviteId: match[2], secret: match[3] } : undefined;
}

async function sessionKey() {
  const configured = process.env.ECONARA_SESSION_SECRET || getOperatorKey();
  if (!configured || !/^[A-Za-z0-9_-]{43,128}$/.test(configured)) return;
  return crypto.subtle.importKey("raw", encoder.encode(configured), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function createActorSession(companyId: string, credentialId: string, credentialExpiresAt: number) {
  const key = await sessionKey();
  if (!key) throw new Error("Session signing is unavailable.");
  const expiry = Math.min(Math.floor(credentialExpiresAt / 1000), Math.floor(Date.now() / 1000) + ACTOR_SESSION_SECONDS);
  const payload = `ecs1.${companyId}.${credentialId}.${expiry}.${crypto.randomUUID().replaceAll("-", "")}`;
  const proof = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(payload)));
  return `${payload}.${Array.from(proof, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export async function verifyActorSession(value: string): Promise<ActorSession | undefined> {
  const match = sessionPattern.exec(value);
  if (!match) return;
  const [, payload, companyId, credentialId, expiry, sessionId, signature] = match;
  const expiresAt = Number(expiry) * 1000;
  if (expiresAt <= Date.now()) return;
  const key = await sessionKey();
  if (!key) return;
  const proof = Uint8Array.from(signature.match(/../g)!, (byte) => Number.parseInt(byte, 16));
  if (await crypto.subtle.verify("HMAC", key, proof, encoder.encode(payload))) {
    return { companyId, credentialId, expiresAt, sessionId };
  }
}

export function getCookie(request: Request, name: string): string | undefined {
  return request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

export function bearerCredential(request: Request): string | undefined {
  return /^Bearer ([A-Za-z0-9_.-]{1,256})$/i.exec(request.headers.get("authorization") ?? "")?.[1];
}
