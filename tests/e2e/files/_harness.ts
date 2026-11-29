import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { CapBACAttenuator, CapBACTokenError } from "../../../src/lib/identity/capbac";
import { RoleGraph } from "../../../src/lib/identity/role-graph";
import type { CapBACAuthorityToken } from "../../../src/lib/identity/types";

export type EconaraServerMode = "dev" | "start" | "auto";

export interface StartEconaraServerOptions {
  mode?: EconaraServerMode;
  startupTimeoutMs?: number;
  probeTimeoutMs?: number;
  env?: Record<string, string | undefined>;
  seedHistoricalFiles?: boolean;
  /** Isolated storage owned and cleaned up by a test that restarts the server. */
  storage?: { dataDir: string; operatorKey: string };
}

const operatorKeys = new Map<string, string>();

export interface EconaraTestServerHandle {
  baseUrl: string;
  dataDir: string;
  operatorKey: string;
  mode: "dev" | "start" | "external";
  external: boolean;
  pid?: number;
  stop: (signal?: "SIGTERM" | "SIGKILL") => Promise<void>;
  getLogs: () => string[];
}

export interface TestActorLike {
  actorId: string;
  companyId?: string;
  capbacToken?: string;
  headers?: Record<string, string>;
}

export interface JsonResponse<T = unknown> {
  status: number;
  ok: boolean;
  headers: Headers;
  data: T | null;
  rawText: string;
}

export interface RawResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  body: Buffer;
}

export interface RequestJsonInit {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  actor?: TestActorLike;
  timeoutMs?: number;
  redirect?: RequestRedirect;
}

export interface RequestRawInit {
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer | Uint8Array | string;
  actor?: TestActorLike;
  timeoutMs?: number;
  redirect?: RequestRedirect;
}

export interface MultipartFileSpec {
  fieldName?: string;
  filename: string;
  content: Buffer | Uint8Array | string;
  contentType?: string;
}

export interface UploadMultipartSpec {
  fields?: Record<string, string>;
  files?: MultipartFileSpec[];
  actor?: TestActorLike;
  headers?: Record<string, string>;
  method?: string;
  timeoutMs?: number;
}

export interface UploadMultipartOptions {
  actor?: TestActorLike;
  headers?: Record<string, string>;
  method?: string;
  timeoutMs?: number;
}

export interface SSEEvent {
  event: string;
  data: unknown;
  rawData: string;
  id?: string;
}

export interface ReadSSEOptions {
  headers?: Record<string, string>;
  actor?: TestActorLike;
  lastEventId?: string | number;
  maxEvents?: number;
  timeoutMs?: number;
  stopPredicate?: (evt: SSEEvent) => boolean;
}

export interface TestActorFixture {
  actorId: string;
  companyId: string;
  /** Named credential for the production scoped API. */
  accessKey: string;
  workspaceId?: string;
  projectId?: string;
  projectSlug?: string;
  capbacToken?: string;
  tokenObject?: CapBACAuthorityToken;
  /** Operator credentials for the legacy compatibility API in this isolated fixture. */
  headers: Record<string, string>;
}

export interface SignedTenantBundle {
  companyId: string;
  workspaceId: string;
  projectId: string;
  founderActorId: string;
  founderPublicKeyHex: string;
  founderPrivateKeyHex: string;
  rootCapBACToken: CapBACAuthorityToken;
  rootCapBACTokenRaw: string;
  signedFounder: TestActorFixture;
  signedAgent: TestActorFixture;
}

export interface CrossCompanyBundle {
  companyId: string;
  actorId: string;
  accessKey: string;
  workspaceId: string;
  projectId: string;
  founderPublicKeyHex: string;
  founderPrivateKeyHex: string;
  rootCapBACToken: CapBACAuthorityToken;
  rootCapBACTokenRaw: string;
  headers: Record<string, string>;
}

export interface TestActorsBundle {
  executive: TestActorFixture;
  collaborator: TestActorFixture;
  developer: TestActorFixture;
  viewer: TestActorFixture;
  agent: TestActorFixture;
  signedTenant: SignedTenantBundle;
  signedFounder: TestActorFixture;
  signedAgent: TestActorFixture;
  crossCompany: CrossCompanyBundle;
}

export interface MintAttenuatedTokenOptions {
  actionPattern?: string;
  constraints?: CapBACAuthorityToken["constraints"];
  validUntil?: string;
  validFrom?: string;
  delegationDepth?: number;
  issuerKeyId?: string;
}

const DEFAULT_STARTUP_TIMEOUT_MS = 120_000;
const DEFAULT_HTTP_TIMEOUT_MS = 15_000;
const DEFAULT_RAW_TIMEOUT_MS = 30_000;
const MAX_LOG_LINES = 150;

const actorBundleCache = new Map<string, Promise<TestActorsBundle>>();

function resolveRepoRoot(): string {
  if (typeof __dirname === "string") {
    return path.resolve(__dirname, "../../..");
  }
  return process.cwd();
}

function stripAnsi(input: string): string {
  return input
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "");
}

function normalizeLoopbackUrl(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(cleaned);
    if (parsed.hostname === "localhost" || parsed.hostname === "::1" || parsed.hostname === "[::1]") {
      parsed.hostname = "127.0.0.1";
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return cleaned;
  }
}

function resolveRouteUrl(baseUrl: string, routePath: string): string {
  if (/^https?:\/\//i.test(routePath)) {
    return routePath;
  }
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const normalizedPath = routePath.startsWith("/") ? routePath : `/${routePath}`;
  return `${normalizedBase}${normalizedPath}`;
}

function mergeHeaders(
  ...sources: Array<Record<string, string> | undefined>
): Headers {
  const merged = new Headers();
  for (const src of sources) {
    if (!src) continue;
    for (const [key, value] of Object.entries(src)) {
      if (value !== undefined) {
        merged.set(key, value);
      }
    }
  }
  return merged;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "AbortError" || name === "TimeoutError";
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function resolveServerMode(
  repoRoot: string,
  requested?: EconaraServerMode
): Promise<"dev" | "start"> {
  const mode = requested ?? (process.env.ECONARA_E2E_SERVER_MODE as EconaraServerMode | undefined) ?? "auto";
  if (mode === "dev" || mode === "start") return mode;
  try {
    await fs.stat(path.join(repoRoot, ".next", "BUILD_ID"));
    return "start";
  } catch {
    return "dev";
  }
}

function killProcessGroup(pid: number, signal: NodeJS.Signals): void {
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // Fallback to direct PID if process group already gone
    }
  }
  try {
    process.kill(pid, signal);
  } catch {
    // Ignore ESRCH
  }
}

async function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return true;
  }
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (exited: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off("exit", onExit);
      resolve(exited);
    };
    const onExit = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    child.once("exit", onExit);
  });
}

async function pollServerReady(
  baseUrl: string,
  timeoutMs: number,
  probeTimeoutMs: number,
  child?: ChildProcess,
  getLogs?: () => string[]
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastStatus: string | number = "no-response";

  while (Date.now() < deadline) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) {
      const logTail = getLogs ? getLogs().slice(-30).join("\n") : "";
      throw new Error(
        `Econara Next.js server exited prematurely (code=${String(child.exitCode)}, signal=${String(
          child.signalCode
        )}) before becoming ready.\nRecent logs:\n${logTail}`
      );
    }

    try {
      const res = await fetchWithTimeout(
        resolveRouteUrl(baseUrl, "/api/health"),
        { method: "GET" },
        probeTimeoutMs
      );
      lastStatus = res.status;
      if (res.status === 200) {
        const payload = (await res.json()) as { ready?: boolean };
        if (payload.ready) return;
      }
    } catch (err) {
      lastStatus = err instanceof Error ? err.message : String(err);
    }

    await sleep(150);
  }

  const logTail = getLogs ? getLogs().slice(-30).join("\n") : "";
  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for ${baseUrl}/api/health to return 200 (last=${String(
      lastStatus
    )}).\nRecent logs:\n${logTail}`
  );
}

/**
 * Starts an isolated Next.js test server on an ephemeral port (or reuses
 * ECONARA_E2E_BASE_URL if set by an outer test runner).
 */
export async function startEconaraTestServer(
  options: StartEconaraServerOptions = {}
): Promise<EconaraTestServerHandle> {
  const startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
  const probeTimeoutMs = options.probeTimeoutMs ?? 2_000;

  const externalBase = process.env.ECONARA_E2E_BASE_URL?.trim();
  if (externalBase && !options.storage && !options.seedHistoricalFiles) {
    const baseUrl = normalizeLoopbackUrl(externalBase);
    const operatorKey = process.env.ECONARA_OPERATOR_KEY?.trim();
    if (!operatorKey) throw new Error("Loopback integration tests require an operator key for the selected instance.");
    await pollServerReady(baseUrl, startupTimeoutMs, probeTimeoutMs);
    return {
      operatorKey,
      baseUrl,
      dataDir: process.env.ECONARA_FILES_DATA_DIR ?? process.env.ECONARA_DATA_DIR ?? "",
      mode: "external",
      external: true,
      stop: async () => {},
      getLogs: () => [],
    };
  }

  const repoRoot = resolveRepoRoot();
  const mode = await resolveServerMode(repoRoot, options.mode);
  const nextBin = path.join(repoRoot, "node_modules", "next", "dist", "bin", "next");

  const dataDir = options.storage?.dataDir ?? await fs.mkdtemp(path.join(os.tmpdir(), "econara-e2e-files-"));
  const filesDataDir = path.join(dataDir, "files");
  const runtimeStorageDir = path.join(dataDir, "runtime");
  await fs.mkdir(filesDataDir, { recursive: true });
  await fs.mkdir(runtimeStorageDir, { recursive: true });

  const operatorKey = options.storage?.operatorKey ?? randomBytes(32).toString("base64url");
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...(options.env ?? {}),
    NODE_ENV: mode === "start" ? "production" : "development",
    NEXT_TELEMETRY_DISABLED: "1",
    ECONARA_OPERATOR_KEY: operatorKey,
    ECONARA_FILES_DATA_DIR: filesDataDir,
    ECONARA_STORAGE_DIR: dataDir,
    ECONARA_DATA_DIR: dataDir,
    ECONARA_RUNTIME_STORAGE_DIR: runtimeStorageDir,
  };
  delete childEnv.PORT;
  delete childEnv.ECONARA_PUBLIC_ORIGIN;
  if (options.seedHistoricalFiles) {
    childEnv.ECONARA_COMPANY_ID = "company-atlas";
    childEnv.ECONARA_COMPANY_NAME = "Atlas Files Fixtures";
    try {
      await promisify(execFile)(process.execPath, ["--import", "tsx", "tests/e2e/files/_seed.ts"], {
        cwd: repoRoot, env: childEnv, timeout: 25_000,
      });
    } catch (error) {
      if (!options.storage) await fs.rm(dataDir, { recursive: true, force: true });
      throw error;
    }
  }

  const logs: string[] = [];
  const pushLog = (source: "stdout" | "stderr", chunk: Buffer) => {
    const clean = stripAnsi(chunk.toString("utf8"));
    for (const line of clean.split(/\r?\n/)) {
      const trimmed = line.trimEnd();
      if (!trimmed) continue;
      logs.push(`[${source}] ${trimmed}`);
      if (logs.length > MAX_LOG_LINES) {
        logs.shift();
      }
    }
  };
  const getLogs = () => logs.slice();

  const child = spawn(process.execPath, [nextBin, mode, "-p", "0", "-H", "127.0.0.1"], {
    cwd: repoRoot,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });

  let stopped = false;

  const syncSafetyCleanup = () => {
    if (stopped) return;
    stopped = true;
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      killProcessGroup(child.pid, "SIGKILL");
    }
    if (!options.storage) {
      try {
        fsSync.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        // Best-effort sync cleanup on process exit
      }
    }
  };

  process.once("exit", syncSafetyCleanup);

  const stop = async (signal: "SIGTERM" | "SIGKILL" = "SIGTERM"): Promise<void> => {
    if (stopped) return;
    stopped = true;
    process.off("exit", syncSafetyCleanup);
    if (capturedBaseUrl) {
      operatorKeys.delete(capturedBaseUrl);
      actorBundleCache.delete(capturedBaseUrl);
    }

    if (child.pid && child.exitCode === null && child.signalCode === null) {
      if (process.platform === "win32") {
        child.kill(signal);
      } else {
        killProcessGroup(child.pid, signal);
      }
      const exitedGracefully = await waitForChildExit(child, 5_000);
      if (!exitedGracefully && child.pid) {
        if (process.platform === "win32") {
          child.kill("SIGKILL");
        } else {
          killProcessGroup(child.pid, "SIGKILL");
        }
        await waitForChildExit(child, 2_000);
      }
    }

    child.stdout?.destroy();
    child.stderr?.destroy();

    if (!options.storage) await fs.rm(dataDir, { recursive: true, force: true });
  };

  let capturedBaseUrl: string | null = null;
  let earlyFailure: Error | null = null;

  const localUrlPromise = new Promise<string>((resolve, reject) => {
    let settled = false;
    const finishResolve = (url: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(url);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };

    const inspectChunk = (source: "stdout" | "stderr", chunk: Buffer) => {
      pushLog(source, chunk);
      if (capturedBaseUrl) return;
      const clean = stripAnsi(chunk.toString("utf8"));
      const match = clean.match(/-\s+Local:\s+(https?:\/\/[^\s]+)/);
      if (match && match[1]) {
        capturedBaseUrl = normalizeLoopbackUrl(match[1]);
        finishResolve(capturedBaseUrl);
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => inspectChunk("stdout", chunk));
    child.stderr?.on("data", (chunk: Buffer) => inspectChunk("stderr", chunk));

    child.once("error", (err) => {
      earlyFailure = err;
      finishReject(
        new Error(`Failed to spawn Next.js server (${mode}): ${err.message}\n${logs.join("\n")}`)
      );
    });

    child.once("exit", (code, signal) => {
      if (!capturedBaseUrl) {
        const err = new Error(
          `Next.js server (${mode}) exited before reporting listening URL (code=${String(
            code
          )}, signal=${String(signal)}).\nRecent logs:\n${logs.join("\n")}`
        );
        earlyFailure = err;
        finishReject(err);
      }
    });

    const timer = setTimeout(() => {
      finishReject(
        new Error(
          `Timed out after ${startupTimeoutMs}ms waiting for Next.js server (${mode}) Local URL.\nRecent logs:\n${logs.join(
            "\n"
          )}`
        )
      );
    }, startupTimeoutMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
  });

  try {
    const baseUrl = await localUrlPromise;
    if (earlyFailure) {
      throw earlyFailure;
    }
    await pollServerReady(baseUrl, startupTimeoutMs, probeTimeoutMs, child, getLogs);
    operatorKeys.set(baseUrl, operatorKey);

    return {
      baseUrl,
      dataDir,
      operatorKey,
      mode,
      external: false,
      pid: child.pid,
      stop,
      getLogs,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}

export async function stopEconaraTestServer(
  handle: EconaraTestServerHandle | null | undefined
): Promise<void> {
  if (!handle) return;
  await handle.stop();
}

/**
 * Builds canonical Econara actor/tenant/CapBAC HTTP request headers.
 */
export function actorHeaders(actor: TestActorLike): Record<string, string> {
  const headers: Record<string, string> = {
    "x-actor-id": actor.actorId,
  };
  if (actor.companyId) {
    headers["x-company-id"] = actor.companyId;
  }
  if (actor.capbacToken) {
    headers["x-capbac-token"] = actor.capbacToken;
  }
  return headers;
}

function fixtureHeaders(actor: TestActorLike): Record<string, string> {
  return actor.headers ?? actorHeaders(actor);
}

/**
 * Real HTTP JSON client helper. Never throws on non-2xx HTTP statuses.
 */
export async function requestJson<T = unknown>(
  baseUrl: string,
  routePath: string,
  init: RequestJsonInit = {}
): Promise<JsonResponse<T>> {
  const headers = mergeHeaders(
    init.actor ? fixtureHeaders(init.actor) : undefined,
    init.headers
  );

  let bodyToSend: BodyInit | undefined;
  if (init.body !== undefined) {
    if (typeof init.body === "string") {
      bodyToSend = init.body;
    } else if (Buffer.isBuffer(init.body) || init.body instanceof Uint8Array) {
      bodyToSend = new Uint8Array(init.body);
    } else {
      bodyToSend = JSON.stringify(init.body);
      if (!headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
    }
  }

  const res = await fetchWithTimeout(
    resolveRouteUrl(baseUrl, routePath),
    {
      method: init.method ?? "GET",
      headers,
      body: bodyToSend,
      redirect: init.redirect,
    },
    init.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS
  );

  const rawText = await res.text();
  let data: T | null = null;
  if (rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText) as T;
    } catch {
      data = null;
    }
  }

  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    data,
    rawText,
  };
}

/**
 * Real HTTP binary/raw client helper for byte-level SHA-256 verification,
 * ETag / If-None-Match checks, SSR HTML checks, and Range (206) requests.
 */
export async function requestRaw(
  baseUrl: string,
  routePath: string,
  init: RequestRawInit = {}
): Promise<RawResponse> {
  const headers = mergeHeaders(
    init.actor ? fixtureHeaders(init.actor) : undefined,
    init.headers
  );

  let bodyToSend: BodyInit | undefined;
  if (init.body !== undefined) {
    bodyToSend = typeof init.body === "string" ? init.body : new Uint8Array(init.body);
  }

  const res = await fetchWithTimeout(
    resolveRouteUrl(baseUrl, routePath),
    {
      method: init.method ?? "GET",
      headers,
      body: bodyToSend,
      redirect: init.redirect,
    },
    init.timeoutMs ?? DEFAULT_RAW_TIMEOUT_MS
  );

  const arrayBuffer = await res.arrayBuffer();
  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    body: Buffer.from(arrayBuffer),
  };
}

function isFormDataInstance(value: FormData | UploadMultipartSpec): value is FormData {
  return typeof FormData !== "undefined" && value instanceof FormData;
}

function isUploadMultipartOptions(
  value: Record<string, string> | UploadMultipartOptions
): value is UploadMultipartOptions {
  return (
    "actor" in value ||
    "headers" in value ||
    "method" in value ||
    "timeoutMs" in value
  );
}

/**
 * Real HTTP multipart/form-data upload helper.
 * Supports either an explicit FormData + optional headers/options OR an UploadMultipartSpec object.
 */
export async function uploadMultipart<T = unknown>(
  baseUrl: string,
  routePath: string,
  formOrSpec: FormData | UploadMultipartSpec,
  headersOrInit?: Record<string, string> | UploadMultipartOptions
): Promise<JsonResponse<T>> {
  let formData: FormData;
  let method = "POST";
  let timeoutMs = DEFAULT_RAW_TIMEOUT_MS;
  const headerSources: Array<Record<string, string> | undefined> = [];

  if (isFormDataInstance(formOrSpec)) {
    formData = formOrSpec;
  } else {
    formData = new FormData();
    if (formOrSpec.fields) {
      for (const [key, val] of Object.entries(formOrSpec.fields)) {
        formData.append(key, val);
      }
    }
    if (formOrSpec.files) {
      for (const file of formOrSpec.files) {
        const payload =
          typeof file.content === "string" ? file.content : new Uint8Array(file.content);
        const blob = new Blob([payload], {
          type: file.contentType ?? "application/octet-stream",
        });
        formData.append(file.fieldName ?? "file", blob, file.filename);
      }
    }
    if (formOrSpec.actor) headerSources.push(fixtureHeaders(formOrSpec.actor));
    if (formOrSpec.headers) headerSources.push(formOrSpec.headers);
    if (formOrSpec.method) method = formOrSpec.method;
    if (formOrSpec.timeoutMs !== undefined) timeoutMs = formOrSpec.timeoutMs;
  }

  if (headersOrInit) {
    if (isUploadMultipartOptions(headersOrInit)) {
      if (headersOrInit.actor) headerSources.push(fixtureHeaders(headersOrInit.actor));
      if (headersOrInit.headers) headerSources.push(headersOrInit.headers);
      if (headersOrInit.method) method = headersOrInit.method;
      if (headersOrInit.timeoutMs !== undefined) timeoutMs = headersOrInit.timeoutMs;
    } else {
      headerSources.push(headersOrInit as Record<string, string>);
    }
  }

  const headers = mergeHeaders(...headerSources);
  // Never manually pass Content-Type so fetch emits multipart/form-data with boundary.
  headers.delete("content-type");

  const res = await fetchWithTimeout(
    resolveRouteUrl(baseUrl, routePath),
    {
      method,
      headers,
      body: formData,
    },
    timeoutMs
  );

  const rawText = await res.text();
  let data: T | null = null;
  if (rawText.trim().length > 0) {
    try {
      data = JSON.parse(rawText) as T;
    } catch {
      data = null;
    }
  }

  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    data,
    rawText,
  };
}

/**
 * Real Server-Sent Events (SSE) client helper.
 */
export async function readSSE(
  baseUrl: string,
  routePath: string,
  options: ReadSSEOptions = {}
): Promise<SSEEvent[]> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const ac = new AbortController();
  const headers = mergeHeaders(
    options.actor ? fixtureHeaders(options.actor) : undefined,
    options.headers,
    options.lastEventId !== undefined
      ? { "Last-Event-ID": String(options.lastEventId) }
      : undefined
  );

  const deadline = Date.now() + timeoutMs;
  let headersReceived = false;
  let timedOut = false;

  const overallTimer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, timeoutMs);
  if (typeof overallTimer.unref === "function") {
    overallTimer.unref();
  }

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const events: SSEEvent[] = [];

  const processFrame = (frame: string): boolean => {
    if (!frame.trim()) return false;
    let eventName = "message";
    const dataLines: string[] = [];
    let eventId: string | undefined;

    for (const line of frame.split("\n")) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        const piece = line.slice(5);
        dataLines.push(piece.startsWith(" ") ? piece.slice(1) : piece);
      } else if (line.startsWith("id:")) {
        eventId = line.slice(3).trim();
      }
    }

    const dataText = dataLines.join("\n");
    if (dataText.length > 0) {
      let parsed: unknown = dataText;
      try {
        parsed = JSON.parse(dataText);
      } catch {
        parsed = dataText;
      }
      const evt: SSEEvent = {
        event: eventName,
        data: parsed,
        rawData: dataText,
        id: eventId,
      };
      events.push(evt);
      if (options.stopPredicate && options.stopPredicate(evt)) {
        return true;
      }
      if (options.maxEvents && events.length >= options.maxEvents) {
        return true;
      }
    }
    return false;
  };

  try {
    const res = await fetch(resolveRouteUrl(baseUrl, routePath), {
      method: "GET",
      headers,
      signal: ac.signal,
    });

    if (!res.ok) {
      throw new Error(`SSE endpoint ${routePath} returned HTTP ${res.status}`);
    }
    if (!res.body) {
      throw new Error(`SSE endpoint ${routePath} returned empty body`);
    }

    headersReceived = true;
    reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (Date.now() < deadline && !timedOut && !ac.signal.aborted) {
      const remainingMs = Math.max(1, deadline - Date.now());
      let stepTimer: NodeJS.Timeout | undefined;
      const timeoutPromise = new Promise<{
        done: true;
        value: undefined;
        timedOut: true;
      }>((resolve) => {
        stepTimer = setTimeout(
          () => resolve({ done: true, value: undefined, timedOut: true }),
          remainingMs
        );
        if (typeof stepTimer.unref === "function") {
          stepTimer.unref();
        }
      });

      const readPromise = reader.read();
      readPromise.catch(() => {
        // Avoid unhandled rejection if timeoutPromise settles first and finally aborts
      });

      let chunk: { done: boolean; value?: Uint8Array; timedOut: boolean };
      try {
        chunk = await Promise.race([
          readPromise.then((r) => ({ done: r.done, value: r.value, timedOut: false })),
          timeoutPromise,
        ]);
      } catch (err) {
        if (stepTimer) clearTimeout(stepTimer);
        if (headersReceived && timedOut && isAbortError(err)) {
          break;
        }
        throw err;
      }
      if (stepTimer) clearTimeout(stepTimer);

      if (chunk.timedOut) {
        timedOut = true;
        break;
      }

      if (chunk.value) {
        buffer = (buffer + decoder.decode(chunk.value, { stream: true })).replace(
          /\r\n/g,
          "\n"
        );
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const frame of parts) {
          if (processFrame(frame)) {
            return events;
          }
        }
      }

      if (chunk.done) {
        const tail = decoder.decode();
        if (tail) {
          buffer += tail;
        }
        buffer = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
        if (buffer.trim().length > 0) {
          for (const frame of buffer.split("\n\n")) {
            if (processFrame(frame)) {
              return events;
            }
          }
          buffer = "";
        }
        break;
      }
    }

    return events;
  } catch (err) {
    if (headersReceived && timedOut && isAbortError(err)) {
      return events;
    }
    throw err;
  } finally {
    clearTimeout(overallTimer);
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancellation errors on shutdown
      }
    }
    ac.abort();
  }
}

export function sha256Hex(input: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function encodeCapBACToken(token: CapBACAuthorityToken): string {
  return Buffer.from(JSON.stringify(token), "utf8").toString("base64url");
}

/**
 * Derives an authentic Ed25519-signed attenuated CapBAC token using the kernel's
 * CapBACAttenuator while strictly enforcing CapBAC delegation invariants
 * (delegationDepth > 0, actionPattern narrowing, expiration <= parent, and
 * constraint/stateFootprintScope narrowing).
 */
export function mintAttenuatedToken(
  issuerPrivateKeyHex: string,
  parentToken: CapBACAuthorityToken,
  subjectActorId: string,
  options: MintAttenuatedTokenOptions = {}
): CapBACAuthorityToken {
  if (parentToken.delegationDepth <= 0) {
    throw new CapBACTokenError(
      `Token '${parentToken.tokenId}' has delegationDepth 0 and cannot be delegated`,
      "ERR_NON_DELEGABLE_TOKEN",
      { tokenId: parentToken.tokenId }
    );
  }

  const parentUntil = Date.parse(parentToken.validUntil);
  const requestedUntil = options.validUntil ? Date.parse(options.validUntil) : parentUntil;
  if (Number.isNaN(parentUntil) || Number.isNaN(requestedUntil)) {
    throw new CapBACTokenError("Invalid validUntil timestamp format", "ERR_INVALID_TIMESTAMP");
  }
  if (requestedUntil > parentUntil) {
    throw new CapBACTokenError(
      `Attenuated expiration (${options.validUntil}) exceeds parent expiration (${parentToken.validUntil})`,
      "ERR_UNAUTHORIZED_EXPANSION",
      { parentUntil: parentToken.validUntil, requestedUntil: options.validUntil }
    );
  }

  if (options.validFrom !== undefined) {
    const requestedFrom = Date.parse(options.validFrom);
    if (Number.isNaN(requestedFrom)) {
      throw new CapBACTokenError("Invalid validFrom timestamp format", "ERR_INVALID_TIMESTAMP");
    }
  }

  const maxAllowedDepth = parentToken.delegationDepth - 1;
  if (options.delegationDepth !== undefined) {
    if (
      !Number.isInteger(options.delegationDepth) ||
      options.delegationDepth < 0 ||
      options.delegationDepth > maxAllowedDepth
    ) {
      throw new CapBACTokenError(
        `Attenuated delegationDepth (${options.delegationDepth}) must be between 0 and ${maxAllowedDepth}`,
        "ERR_UNAUTHORIZED_EXPANSION",
        {
          parentDelegationDepth: parentToken.delegationDepth,
          requestedDelegationDepth: options.delegationDepth,
        }
      );
    }
  }
  const depth = options.delegationDepth ?? maxAllowedDepth;

  const targetActionPattern = options.actionPattern ?? parentToken.actionPattern;
  if (options.actionPattern !== undefined) {
    if (!RoleGraph.matchesAction(parentToken.actionPattern, options.actionPattern)) {
      throw new CapBACTokenError(
        `Attenuated actionPattern ('${options.actionPattern}') cannot widen parent actionPattern ('${parentToken.actionPattern}')`,
        "ERR_UNAUTHORIZED_EXPANSION",
        {
          parentActionPattern: parentToken.actionPattern,
          requestedActionPattern: options.actionPattern,
        }
      );
    }
  }

  const rawConstraints = options.constraints ?? {};
  const constraints: CapBACAuthorityToken["constraints"] = {};
  if (rawConstraints.maxAmount !== undefined) {
    constraints.maxAmount = rawConstraints.maxAmount;
  }
  if (rawConstraints.resourceIds !== undefined) {
    constraints.resourceIds = rawConstraints.resourceIds;
  }
  if (rawConstraints.allowedCounterparties !== undefined) {
    constraints.allowedCounterparties = rawConstraints.allowedCounterparties;
  }
  if (rawConstraints.stateFootprintScope !== undefined) {
    constraints.stateFootprintScope = rawConstraints.stateFootprintScope;
  }

  // Enforce constraint narrowing identically to CapBACAttenuator.delegateToken + stateFootprintScope
  if (parentToken.constraints.maxAmount !== undefined) {
    if (
      constraints.maxAmount === undefined ||
      constraints.maxAmount > parentToken.constraints.maxAmount
    ) {
      throw new CapBACTokenError(
        `Attenuated maxAmount (${constraints.maxAmount}) cannot exceed parent limit (${parentToken.constraints.maxAmount})`,
        "ERR_UNAUTHORIZED_EXPANSION"
      );
    }
  }

  if (parentToken.constraints.resourceIds && parentToken.constraints.resourceIds.length > 0) {
    if (!constraints.resourceIds || constraints.resourceIds.length === 0) {
      throw new CapBACTokenError(
        "Attenuated token cannot remove parent resourceIds restriction",
        "ERR_UNAUTHORIZED_EXPANSION"
      );
    }
    for (const resId of constraints.resourceIds) {
      if (!parentToken.constraints.resourceIds.includes(resId)) {
        throw new CapBACTokenError(
          `Resource '${resId}' is not permitted by parent token resource restrictions`,
          "ERR_UNAUTHORIZED_EXPANSION"
        );
      }
    }
  }

  if (
    parentToken.constraints.allowedCounterparties &&
    parentToken.constraints.allowedCounterparties.length > 0
  ) {
    if (!constraints.allowedCounterparties || constraints.allowedCounterparties.length === 0) {
      throw new CapBACTokenError(
        "Attenuated token cannot remove parent allowedCounterparties restriction",
        "ERR_UNAUTHORIZED_EXPANSION"
      );
    }
    for (const cp of constraints.allowedCounterparties) {
      if (!parentToken.constraints.allowedCounterparties.includes(cp)) {
        throw new CapBACTokenError(
          `Counterparty '${cp}' is not permitted by parent token restrictions`,
          "ERR_UNAUTHORIZED_EXPANSION"
        );
      }
    }
  }

  if (
    parentToken.constraints.stateFootprintScope &&
    parentToken.constraints.stateFootprintScope.length > 0 &&
    constraints.stateFootprintScope !== undefined
  ) {
    if (constraints.stateFootprintScope.length === 0) {
      throw new CapBACTokenError(
        "Attenuated token cannot remove parent stateFootprintScope restriction",
        "ERR_UNAUTHORIZED_EXPANSION"
      );
    }
    for (const childPrefix of constraints.stateFootprintScope) {
      const isSubsumed =
        childPrefix.length > 0 &&
        parentToken.constraints.stateFootprintScope.some((parentPrefix) =>
          childPrefix.startsWith(parentPrefix)
        );
      if (!isSubsumed) {
        throw new CapBACTokenError(
          `State footprint scope '${childPrefix}' widens parent stateFootprintScope (${parentToken.constraints.stateFootprintScope.join(", ")})`,
          "ERR_UNAUTHORIZED_EXPANSION"
        );
      }
    }
  }

  if (
    (!options.actionPattern || options.actionPattern === parentToken.actionPattern) &&
    options.delegationDepth === undefined &&
    options.validFrom === undefined
  ) {
    return CapBACAttenuator.delegateToken(
      issuerPrivateKeyHex,
      parentToken,
      subjectActorId,
      constraints,
      options.validUntil,
      options.issuerKeyId ?? parentToken.issuerKeyId
    );
  }

  const nowIso = options.validFrom ?? new Date().toISOString();
  const validUntil = new Date(requestedUntil).toISOString();

  return CapBACAttenuator.mintToken(issuerPrivateKeyHex, {
    issuerActorId: parentToken.subjectActorId,
    issuerKeyId: options.issuerKeyId ?? parentToken.issuerKeyId,
    subjectActorId,
    audienceTenantId: parentToken.audienceTenantId,
    actionPattern: targetActionPattern,
    constraints: {
      ...parentToken.constraints,
      ...constraints,
    },
    validFrom: nowIso,
    validUntil,
    delegationDepth: depth,
    parentTokenId: parentToken.tokenId,
  });
}

/**
 * Returns a tampered copy of a CapBACAuthorityToken (invalidating its Ed25519 signature)
 * plus its base64url-encoded header representation.
 */
export function tamperToken(
  token: CapBACAuthorityToken,
  mutator?: (draft: CapBACAuthorityToken) => void
): { token: CapBACAuthorityToken; encoded: string } {
  const clone: CapBACAuthorityToken = JSON.parse(JSON.stringify(token)) as CapBACAuthorityToken;
  if (mutator) {
    mutator(clone);
  } else {
    const firstChar = clone.signature.charAt(0).toLowerCase();
    const flipped = firstChar === "0" ? "1" : "0";
    clone.signature = `${flipped}${clone.signature.slice(1)}`;
  }
  return {
    token: clone,
    encoded: encodeCapBACToken(clone),
  };
}

interface SignupResponse {
  success?: boolean;
  error?: string;
  tenant?: {
    companyId: string;
    workspaceId: string;
    founderActorId: string;
    founderPublicKeyHex: string;
    founderPrivateKeyHex?: string;
    rootCapBACToken: string;
  };
}

async function ensureIdentityActor(
  baseUrl: string,
  operatorKey: string,
  companyId: string,
  existingIds: Set<string>,
  payload: {
    actorId: string;
    name: string;
    category: "human" | "agent" | "system" | "external_company";
    roles: string[];
    trustLevel: "low" | "medium" | "high" | "autonomous" | "supervised";
  }
): Promise<void> {
  if (existingIds.has(payload.actorId)) {
    return;
  }
  const res = await requestJson<{ success?: boolean; error?: string }>(
    baseUrl,
    `/api/tenants/${encodeURIComponent(companyId)}/identity`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${operatorKey}` },
      body: payload,
    }
  );
  if (res.status === 201) {
    existingIds.add(payload.actorId);
    return;
  }
  const errMsg = (res.data?.error ?? res.rawText).toLowerCase();
  if (res.status === 400 && (errMsg.includes("already") || errMsg.includes("exists"))) {
    existingIds.add(payload.actorId);
    return;
  }
  throw new Error(
    `Failed to register test actor '${payload.actorId}' on '${companyId}': HTTP ${res.status} ${res.rawText}`
  );
}

async function bootstrapTestActors(baseUrl: string): Promise<TestActorsBundle> {
  const operatorKey = operatorKeys.get(baseUrl);
  if (!operatorKey) throw new Error("Historical Files fixtures require an isolated test server.");
  const operator = { Authorization: `Bearer ${operatorKey}` };
  const compatibilityHeaders = (companyId: string) => ({ ...operator, "x-company-id": companyId });
  async function accessKey(companyId: string, actorId: string) {
    const response = await requestJson<{ key?: string; error?: string }>(baseUrl, `/api/core/access?companyId=${companyId}`, {
      method: "POST", headers: operator, body: { action: "issue_key", actorId, label: "Files acceptance" },
    });
    if (response.status !== 201 || !response.data?.key) {
      throw new Error(`Failed to credential ${actorId}: HTTP ${response.status} ${response.data?.error ?? ""}`);
    }
    return response.data.key;
  }

  const executive: TestActorFixture = {
    actorId: "actor:human:elena_v",
    companyId: "company-atlas",
    accessKey: await accessKey("company-atlas", "actor:human:elena_v"),
    headers: compatibilityHeaders("company-atlas"),
  };

  const collaborator: TestActorFixture = {
    actorId: "actor:human:alex_r",
    companyId: "company-atlas",
    accessKey: await accessKey("company-atlas", "actor:human:alex_r"),
    workspaceId: "ws-fleet-ops",
    projectId: "proj-contract-settlement",
    projectSlug: "contract-settlement",
    headers: compatibilityHeaders("company-atlas"),
  };

  const developer: TestActorFixture = {
    actorId: "actor:human:dev_marcus",
    companyId: "company-atlas",
    accessKey: await accessKey("company-atlas", "actor:human:dev_marcus"),
    workspaceId: "ws-fleet-ops",
    projectId: "proj-contract-settlement",
    projectSlug: "contract-settlement",
    headers: compatibilityHeaders("company-atlas"),
  };

  const viewer: TestActorFixture = {
    actorId: "actor:human:viewer_sam",
    companyId: "company-atlas",
    accessKey: await accessKey("company-atlas", "actor:human:viewer_sam"),
    workspaceId: "ws-emea-ops",
    projectId: "proj-route-eu",
    projectSlug: "route-eu",
    headers: compatibilityHeaders("company-atlas"),
  };

  const agent: TestActorFixture = {
    actorId: "actor:agent:e2e_file_agent",
    companyId: "company-atlas",
    accessKey: await accessKey("company-atlas", "actor:agent:e2e_file_agent"),
    workspaceId: "ws-fleet-ops",
    projectId: "proj-contract-settlement",
    projectSlug: "contract-settlement",
    headers: compatibilityHeaders("company-atlas"),
  };

  // 2. Provision an isolated Ed25519 CapBAC tenant for cryptographically signed agent & delegation tests
  const capbacSuffix = randomUUID().slice(0, 8);
  const signedCompanyId = `company-e2e-capbac-${capbacSuffix}`;
  const signedSignup = await requestJson<SignupResponse>(baseUrl, "/api/provisioning/signup", {
    method: "POST",
    headers: operator,
    body: {
      companyId: signedCompanyId,
      companyName: "E2E CapBAC Corp",
      industry: "transportation_and_logistics",
      founder: {
        actorId: "actor:human:e2e_founder",
        name: "E2E CapBAC Founder",
        email: "founder@e2e.internal",
      },
    },
  });

  if (signedSignup.status !== 201 || !signedSignup.data?.tenant?.founderPrivateKeyHex) {
    throw new Error(
      `Failed to provision CapBAC test tenant: HTTP ${signedSignup.status} ${signedSignup.rawText}`
    );
  }

  const signedTenantData = signedSignup.data.tenant;
  const signedFounderPrivateKeyHex = signedTenantData.founderPrivateKeyHex;
  if (!signedFounderPrivateKeyHex) {
    throw new Error("Signed tenant signup did not return founderPrivateKeyHex");
  }
  const rootCapBACToken = JSON.parse(signedTenantData.rootCapBACToken) as CapBACAuthorityToken;
  const rootCapBACTokenRaw = encodeCapBACToken(rootCapBACToken);
  const signedProjectId = `proj-${signedCompanyId}-dispatch`;

  await ensureIdentityActor(baseUrl, operatorKey, signedCompanyId, new Set<string>(), {
    actorId: "actor:agent:e2e_capbac_bot",
    name: "E2E Signed CapBAC Agent",
    category: "agent",
    roles: [],
    trustLevel: "autonomous",
  });
  for (const scope of [
    `workspaceId=${signedTenantData.workspaceId}`, `workspaceId=${signedTenantData.workspaceId}&projectId=${signedProjectId}`,
  ]) {
    const result = await requestJson(baseUrl, `/api/core/access?companyId=${signedCompanyId}&${scope}`, {
      method: "POST", headers: operator, body: { action: "grant_role", actorId: "actor:agent:e2e_capbac_bot", roleId: "role:core:manager" },
    });
    if (result.status !== 200) throw new Error(`Could not scope the signed Files test agent: HTTP ${result.status}`);
  }

  const shorterValidUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const agentToken = mintAttenuatedToken(
    signedFounderPrivateKeyHex,
    rootCapBACToken,
    "actor:agent:e2e_capbac_bot",
    {
      constraints: { stateFootprintScope: ["files/", "deployments/"] },
      validUntil: shorterValidUntil,
    }
  );
  const agentTokenRaw = encodeCapBACToken(agentToken);

  const signedFounder: TestActorFixture = {
    actorId: signedTenantData.founderActorId,
    companyId: signedCompanyId,
    accessKey: await accessKey(signedCompanyId, signedTenantData.founderActorId),
    workspaceId: signedTenantData.workspaceId,
    projectId: signedProjectId,
    projectSlug: "mission-control",
    capbacToken: rootCapBACTokenRaw,
    tokenObject: rootCapBACToken,
    headers: compatibilityHeaders(signedCompanyId),
  };

  const signedAgent: TestActorFixture = {
    actorId: "actor:agent:e2e_capbac_bot",
    companyId: signedCompanyId,
    accessKey: await accessKey(signedCompanyId, "actor:agent:e2e_capbac_bot"),
    workspaceId: signedTenantData.workspaceId,
    projectId: signedProjectId,
    projectSlug: "mission-control",
    capbacToken: agentTokenRaw,
    tokenObject: agentToken,
    headers: compatibilityHeaders(signedCompanyId),
  };

  const signedTenant: SignedTenantBundle = {
    companyId: signedCompanyId,
    workspaceId: signedTenantData.workspaceId,
    projectId: signedProjectId,
    founderActorId: signedTenantData.founderActorId,
    founderPublicKeyHex: signedTenantData.founderPublicKeyHex,
    founderPrivateKeyHex: signedFounderPrivateKeyHex,
    rootCapBACToken,
    rootCapBACTokenRaw,
    signedFounder,
    signedAgent,
  };

  // 3. Provision a separate rival tenant for cross-company isolation tests
  const rivalSuffix = randomUUID().slice(0, 8);
  const rivalCompanyId = `company-e2e-rival-${rivalSuffix}`;
  const rivalSignup = await requestJson<SignupResponse>(baseUrl, "/api/provisioning/signup", {
    method: "POST",
    headers: operator,
    body: {
      companyId: rivalCompanyId,
      companyName: "Rival Isolation Corp",
      industry: "ai_compute",
      founder: {
        actorId: "actor:human:rival_exec",
        name: "Rival Executive",
        email: "exec@rival.internal",
      },
    },
  });

  if (rivalSignup.status !== 201 || !rivalSignup.data?.tenant?.founderPrivateKeyHex) {
    throw new Error(
      `Failed to provision cross-company isolation tenant: HTTP ${rivalSignup.status} ${rivalSignup.rawText}`
    );
  }

  const rivalData = rivalSignup.data.tenant;
  const rivalPrivateKeyHex = rivalData.founderPrivateKeyHex;
  if (!rivalPrivateKeyHex) {
    throw new Error("Cross-company signup did not return founderPrivateKeyHex");
  }
  const rivalToken = JSON.parse(rivalData.rootCapBACToken) as CapBACAuthorityToken;
  const rivalTokenRaw = encodeCapBACToken(rivalToken);
  const rivalProjectId = `proj-${rivalCompanyId}-dispatch`;

  const crossCompany: CrossCompanyBundle = {
    companyId: rivalCompanyId,
    actorId: rivalData.founderActorId,
    accessKey: await accessKey(rivalCompanyId, rivalData.founderActorId),
    workspaceId: rivalData.workspaceId,
    projectId: rivalProjectId,
    founderPublicKeyHex: rivalData.founderPublicKeyHex,
    founderPrivateKeyHex: rivalPrivateKeyHex,
    rootCapBACToken: rivalToken,
    rootCapBACTokenRaw: rivalTokenRaw,
    headers: compatibilityHeaders(rivalCompanyId),
  };

  return {
    executive,
    collaborator,
    developer,
    viewer,
    agent,
    signedTenant,
    signedFounder,
    signedAgent,
    crossCompany,
  };
}

/**
 * Idempotently bootstraps and caches all E2E actor and tenant fixtures against
 * the running Econara server.
 */
export async function getTestActors(
  baseUrl: string,
  options: { forceRefresh?: boolean } = {}
): Promise<TestActorsBundle> {
  const key = normalizeLoopbackUrl(baseUrl);
  if (options.forceRefresh) {
    actorBundleCache.delete(key);
  }
  let pending = actorBundleCache.get(key);
  if (!pending) {
    pending = bootstrapTestActors(key).catch((err) => {
      actorBundleCache.delete(key);
      throw err;
    });
    actorBundleCache.set(key, pending);
  }
  return pending;
}
