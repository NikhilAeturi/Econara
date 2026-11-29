import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { request } from "node:https";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { verifyScopedAuditEvidence } from "../src/lib/core/scoped-audit";
import type { ScopedAuditEvidence } from "../src/lib/core/audit-types";

const loopback = "127.0.0.1";
const childEnv: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("ECONARA_"))),
  NODE_ENV: "production",
};
const caddy = process.env.ECONARA_CADDY ?? "caddy";

type Deployment = { directory: string; buildId: string; next: string };

function deployment(input: string): Deployment {
  const directory = resolve(input);
  const configured = [".env", ".env.local", ".env.production", ".env.production.local"]
    .find((file) => existsSync(join(directory, file)));
  assert.ok(!configured, `Use a clean release directory without production credentials (${configured} found).`);
  return {
    directory,
    buildId: readFileSync(join(directory, ".next", "BUILD_ID"), "utf8").trim(),
    next: join(directory, "node_modules", "next", "dist", "bin", "next"),
  };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((ready, failed) => server.once("error", failed).listen(0, loopback, ready));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  await new Promise<void>((closed) => server.close(() => closed()));
  return address.port;
}

async function until(label: string, check: () => Promise<boolean>) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function stop(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  child.kill("SIGTERM");
  await Promise.race([exited, delay(3_000, undefined, { ref: false })]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await exited;
  }
}

async function rehearse(previous: Deployment, candidate: Deployment) {
  assert.notEqual(previous.buildId, candidate.buildId, "Choose two different production builds.");
  const ports = new Set<number>();
  while (ports.size < 4) ports.add(await freePort());
  const [upstream, standby, httpsPort, adminPort] = [...ports];
  const origin = `https://${loopback}:${httpsPort}`;
  const temporary = mkdtempSync(join(tmpdir(), "econara-rehearsal-"));
  const live = join(temporary, "live");
  const restored = join(temporary, "restored");
  const backup = join(temporary, "backup.tar");
  const certificate = join(temporary, "certificate.pem");
  const privateKey = join(temporary, "private-key.pem");
  const config = join(temporary, "Caddyfile");
  const operatorKey = randomBytes(32).toString("base64url");
  const sessionSecret = randomBytes(32).toString("base64url");
  const children: ChildProcess[] = [];
  const launchErrors: Error[] = [];

  function launch(label: string, command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
    const output = openSync(join(temporary, `${label}.log`), "w", 0o600);
    try {
      const child = spawn(command, args, { cwd, env, stdio: ["ignore", output, output] });
      child.on("error", (error) => launchErrors.push(error));
      children.push(child);
      return child;
    } finally {
      closeSync(output);
    }
  }

  function app(label: string, release: Deployment, dataDir: string, port = upstream) {
    return launch(label, process.execPath, [release.next, "start", "--hostname", loopback, "--port", String(port)], release.directory, {
      ...childEnv, NEXT_TELEMETRY_DISABLED: "1",
      ECONARA_DATA_DIR: dataDir, ECONARA_RUNTIME_STORAGE_DIR: join(dataDir, "runtime"), ECONARA_FILES_DATA_DIR: join(dataDir, "files"),
      ECONARA_OPERATOR_KEY: operatorKey, ECONARA_SESSION_SECRET: sessionSecret, ECONARA_PUBLIC_ORIGIN: origin,
    });
  }

  try {
    mkdirSync(live);
    mkdirSync(restored);
    execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1", "-subj", `/CN=${loopback}`,
      "-addext", `subjectAltName=IP:${loopback}`, "-keyout", privateKey, "-out", certificate], { stdio: "ignore" });
    writeFileSync(config, `{
  admin ${loopback}:${adminPort}
  persist_config off
  auto_https disable_redirects
  metrics
}
${origin} {
  bind ${loopback}
  tls "${certificate}" "${privateKey}"
  reverse_proxy ${loopback}:${upstream} {
    health_uri /api/health
    health_interval 1s
    health_timeout 2s
  }
}
`);
    const ca = readFileSync(certificate);
    const tlsRequest = (path: string, body: string | Buffer | undefined, headers: Record<string, string>) =>
      new Promise<{ status: number; data: Buffer; cookies: string[] }>((done, failed) => {
        const client = request(origin + path, { ca, headers, method: body === undefined ? "GET" : "POST", signal: AbortSignal.timeout(5_000) }, (response) => {
          const data: Buffer[] = [];
          response.on("data", (chunk: Buffer) => data.push(chunk));
          response.once("error", failed);
          response.once("end", () => done({ status: response.statusCode ?? 0, data: Buffer.concat(data), cookies: response.headers["set-cookie"] ?? [] }));
        });
        client.once("error", failed);
        client.end(body);
      });
    async function api<T>(path: string, payload?: object, options?: { status?: number; auth?: string; cookie?: string }): Promise<T> {
      const headers: Record<string, string> = {
        "Content-Type": "application/json", "Idempotency-Key": randomUUID(), Origin: origin,
      };
      if (options?.cookie) headers.Cookie = options.cookie;
      else headers.Authorization = `Bearer ${options?.auth ?? operatorKey}`;
      const response = await tlsRequest(path, payload && JSON.stringify(payload), headers);
      assert.equal(response.status, options?.status ?? 200, path);
      return JSON.parse(response.data.toString()) as T;
    }
    const metricHealthy = async (expected: "0" | "1") => {
      const adminOrigin = `http://${loopback}:${adminPort}`;
      const response = await fetch(`${adminOrigin}/metrics`, { headers: { Origin: adminOrigin }, signal: AbortSignal.timeout(2_000) });
      return response.ok && (await response.text()).split("\n")
        .some((line) => line.startsWith("caddy_reverse_proxy_upstreams_healthy{") && line.endsWith(` ${expected}`));
    };
    const ready = async () => {
      if (launchErrors[0]) throw launchErrors[0];
      await until("HTTPS readiness and healthy upstream metric", async () =>
        (await tlsRequest("/api/health", undefined, {})).status === 200 && await metricHealthy("1"));
    };

    launch("reverse-proxy", caddy, ["run", "--config", config, "--adapter", "caddyfile"], temporary, childEnv);
    let active = app("previous", previous, live);
    await ready();
    const login = await tlsRequest("/api/session", JSON.stringify({ key: operatorKey }), { Origin: origin, "Content-Type": "application/json" });
    assert.equal(login.status, 200);
    const cookie = login.cookies.find((item) => item.startsWith("econara_operator="));
    assert.ok(cookie && /;\s*Secure(?:;|$)/i.test(cookie) && /;\s*HttpOnly(?:;|$)/i.test(cookie));
    assert.equal((await tlsRequest("/api/session", JSON.stringify({ key: operatorKey }), {
      Origin: "https://invalid.example", "Content-Type": "application/json",
    })).status, 403);
    const { companyId } = await api<{ companyId: string }>("/api/core/hierarchy", { action: "create_company", name: "Release rehearsal" }, { status: 201, cookie: cookie.split(";")[0] });
    const companyQuery = `companyId=${companyId}`;
    const { workspace } = await api<{ workspace: { id: string } }>(`/api/core/hierarchy?${companyQuery}`, { action: "create_workspace", name: "Operations" }, { status: 201 });
    const workspaceQuery = `${companyQuery}&workspaceId=${workspace.id}`;
    const { project } = await api<{ project: { id: string } }>(`/api/core/hierarchy?${workspaceQuery}`, { action: "create_project", name: "Release validation" }, { status: 201 });
    const projectQuery = `${workspaceQuery}&projectId=${project.id}`;
    const fileData = Buffer.from(`restore verification ${randomUUID()}\n`);
    const files = `/api/core/files?${projectQuery}`;
    const upload = await tlsRequest(`${files}&name=restore-check.txt`, fileData, { Authorization: `Bearer ${operatorKey}`, "Content-Type": "application/octet-stream" });
    assert.equal(upload.status, 201);
    const fileId = (JSON.parse(upload.data.toString()) as { id: string }).id;
    const { member } = await api<{ member: { actorId: string } }>(`/api/core/access?${companyQuery}`, { action: "create_actor", kind: "agent", name: "Release verifier" }, { status: 201 });
    for (const scope of [workspaceQuery, projectQuery]) {
      await api(`/api/core/access?${scope}`, { action: "grant_role", actorId: member.actorId, roleId: "role:core:requester" });
    }
    const { key } = await api<{ key: string }>(`/api/core/access?${companyQuery}`, { action: "issue_key", actorId: member.actorId, label: "Release rehearsal" }, { status: 201 });
    const { resource } = await api<{ resource: { id: string } }>(`/api/core/resources?${companyQuery}`, { action: "register_resource", name: "Release capacity", amount: 10, unit: "units" }, { status: 201 });
    for (const scope of [workspaceQuery, projectQuery]) {
      await api(`/api/hierarchy/snapshot?${scope}`, { action: "allocate", resourceId: resource.id, amount: 8 });
    }
    const resourcePath = `/api/core/operations?${projectQuery}`;
    const requestCapacity = (reason: string) => api<{ operation: { id: string } }>(resourcePath,
      { action: "request", resourceId: resource.id, amount: 2, reason }, { auth: key, status: 201 });
    const { operation } = await requestCapacity("Verify backed-up reservation");
    await api(resourcePath, { action: "approve", operationId: operation.id });
    const auditPath = `/api/audit?${projectQuery}&format=evidence&traceId=${operation.id}`;
    const firstEvidence = await api<ScopedAuditEvidence>(auditPath);
    const trustedKey = firstEvidence.signerPublicKey;
    assert.ok(verifyScopedAuditEvidence(firstEvidence, trustedKey));
    assert.deepEqual(firstEvidence.entries.map(({ status }) => status).sort(), ["approve", "request"]);

    async function checkState() {
      const contents = await tlsRequest(`${files}&download=${fileId}`, undefined, { Authorization: `Bearer ${key}` });
      assert.equal(contents.status, 200);
      assert.deepEqual(contents.data, fileData);
      const evidence = await api<ScopedAuditEvidence>(auditPath);
      assert.ok(verifyScopedAuditEvidence(evidence, trustedKey), "The audit proof must verify against the original signer.");
      // Version two adds signed projections to each unchanged version-one ledger record.
      if (firstEvidence.version === 1 && evidence.version === 2) {
        const originalFields = evidence.entries.map(({ action, footprintKeys, ...record }) => record);
        assert.deepEqual(originalFields, firstEvidence.entries);
      } else {
        assert.deepEqual(evidence.entries, firstEvidence.entries);
      }
      const state = await api<{
        operations: { id: string; status: string }[];
        resources: { resourceId: string; totalCapacity: number; reservedCapacity: number; availableCapacity: number }[];
      }>(resourcePath, undefined, { auth: key });
      assert.equal(state.operations.find(({ id }) => id === operation.id)?.status, "reserved");
      const capacity = state.resources.find(({ resourceId }) => resourceId === resource.id);
      assert.deepEqual([capacity?.totalCapacity, capacity?.reservedCapacity, capacity?.availableCapacity], [8, 2, 6]);
    }

    const competing = app("competing-writer", candidate, live, standby);
    await until("503 from the competing writer", async () =>
      (await fetch(`http://${loopback}:${standby}/api/health`, { signal: AbortSignal.timeout(2_000) })).status === 503);
    await stop(competing);
    await stop(active);
    await until("proxy error and unhealthy upstream metric", async () => {
      const { status } = await tlsRequest("/api/health", undefined, {});
      return [502, 503].includes(status) && await metricHealthy("0");
    });
    console.log("Verified TLS, secure cookies, readiness, writer exclusion, and outage detection.");

    execFileSync("tar", ["-cf", backup, "-C", live, "."], { stdio: "ignore" });
    const checksum = createHash("sha256").update(readFileSync(backup)).digest("hex");
    execFileSync("tar", ["-xf", backup, "-C", restored], { stdio: "ignore" });
    assert.equal(createHash("sha256").update(readFileSync(backup)).digest("hex"), checksum);
    active = app("restored-candidate", candidate, restored);
    await ready();
    await checkState();
    const { operation: restoreOnly } = await requestCapacity("Isolated restore check");
    await stop(active);
    console.log("Restored the tenant, scoped file, credential, and signed ledger evidence from a separate backup archive.");

    active = app("candidate", candidate, live);
    await ready();
    await checkState();
    await api(`${resourcePath}&receipt=${restoreOnly.id}`, undefined, { auth: key, status: 404 });
    const { operation: upgradeWrite } = await requestCapacity("Verify a post-upgrade write survives rollback");
    await stop(active);

    active = app("rollback", previous, live);
    await ready();
    await checkState();
    const receipt = await api<{ operationId: string }>(`${resourcePath}&receipt=${upgradeWrite.id}`, undefined, { auth: key });
    assert.equal(receipt.operationId, upgradeWrite.id);
    const continued = await requestCapacity("Verify the previous build can resume writes after rollback");
    assert.notEqual(continued.operation.id, upgradeWrite.id);
    console.log("Rolled back the app build, verified the compatible upgrade write, and resumed writes on the same data.");
  } finally {
    await Promise.all(children.map(stop));
    rmSync(temporary, { recursive: true, force: true });
  }
}

const [before, after] = process.argv.slice(2);
async function main() {
  if (!before || !after) throw new Error("Usage: node --import tsx scripts/rehearse-release.ts <previous-release> <candidate-release>");
  await rehearse(deployment(before), deployment(after));
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
