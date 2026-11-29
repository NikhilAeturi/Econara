import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import { verifySignature } from "../../../src/lib/crypto/keys";
import {
  actorHeaders,
  type EconaraTestServerHandle,
  getTestActors,
  mintAttenuatedToken,
  readSSE,
  requestJson,
  requestRaw,
  sha256Hex,
  startEconaraTestServer,
  stopEconaraTestServer,
  tamperToken,
  uploadMultipart,
} from "./_harness";

describe("E2E-1 Smoke: Live Econara Server Harness, Streaming & CapBAC Fixtures", () => {
  let server: EconaraTestServerHandle;

  before(async () => {
    server = await startEconaraTestServer({ seedHistoricalFiles: true });
  });
  const operator = () => ({ Authorization: `Bearer ${server.operatorKey}` });

  after(async () => {
    await stopEconaraTestServer(server);
    if (server && !server.external && server.dataDir) {
      await assert.rejects(
        () => fs.stat(server.dataDir),
        /ENOENT/,
        "Temporary isolated server dataDir must be removed after stopEconaraTestServer()"
      );
    }
  });

  it("reaches live GET /api/tenants and verifies company-atlas is seeded", async () => {
    const res = await requestJson<{
      success: boolean;
      count: number;
      tenants: Array<{ companyId: string; name: string }>;
    }>(server.baseUrl, "/api/tenants", { headers: operator() });

    assert.equal(res.status, 200);
    assert.equal(res.ok, true);
    assert.ok(res.data, "Response should parse as JSON");
    assert.equal(res.data.success, true);
    assert.ok(res.data.count >= 1);
    assert.ok(
      res.data.tenants.some((t) => t.companyId === "company-atlas"),
      "Expected seeded company-atlas tenant"
    );
  });

  it("reaches live GET /api/runtime?section=hierarchy and verifies seeded workspaces and projects", async () => {
    const res = await requestJson<{
      success: boolean;
      workspaces: Array<{ id: string; slug: string }>;
      projects: Array<{ id: string; workspaceId: string; slug: string }>;
    }>(server.baseUrl, "/api/runtime?section=hierarchy", { headers: operator() });

    assert.equal(res.status, 200);
    assert.ok(res.data);
    assert.equal(res.data.success, true);
    assert.ok(
      res.data.workspaces.some((w) => w.id === "ws-fleet-ops"),
      "Expected seeded ws-fleet-ops workspace"
    );
    assert.ok(
      res.data.projects.some(
        (p) => p.id === "proj-contract-settlement" && p.workspaceId === "ws-fleet-ops"
      ),
      "Expected seeded proj-contract-settlement under ws-fleet-ops"
    );
  });

  it("reaches live GET /api/tenants/company-atlas/identity and finds seeded actor:human:alex_r", async () => {
    const res = await requestJson<{
      success: boolean;
      actors: Array<{ actorId: string; category: string }>;
      roles: Array<{ roleId: string }>;
    }>(server.baseUrl, "/api/tenants/company-atlas/identity", { headers: operator() });

    assert.equal(res.status, 200);
    assert.ok(res.data);
    assert.equal(res.data.success, true);
    assert.ok(
      res.data.actors.some((a) => a.actorId === "actor:human:alex_r"),
      "Expected seeded actor:human:alex_r in company-atlas identity engine"
    );
  });

  it("receives initial connected SSE frame and handles bounded timeout cleanly on live GET /api/runtime/stream", async () => {
    const events = await readSSE(server.baseUrl, "/api/runtime/stream", {
      headers: operator(),
      maxEvents: 1,
      timeoutMs: 5_000,
      stopPredicate: (evt) => evt.event === "connected",
    });

    assert.ok(events.length >= 1, "Expected at least 1 SSE frame");
    const connected = events.find((e) => e.event === "connected");
    assert.ok(connected, "Expected connected SSE event");
    const payload = connected.data as { status?: string; companyId?: string };
    assert.equal(payload.status, "connected");
    assert.equal(payload.companyId, "company-atlas");

    // Bounded timeout on an open idle stream must return collected events without throwing AbortError
    const timedOutEvents = await readSSE(server.baseUrl, "/api/runtime/stream", {
      headers: operator(),
      stopPredicate: () => false,
      timeoutMs: 500,
    });
    assert.ok(
      timedOutEvents.some((e) => e.event === "connected"),
      "Bounded readSSE timeout must resolve cleanly and preserve collected events"
    );
  });

  it("verifies live SSR routes GET /, GET /overview, GET /workspaces/ws-fleet-ops, and GET /projects/contract-settlement", async () => {
    const diag = () => `\nServer logs:\n${server.getLogs().slice(-25).join("\n")}`;
    const rootRes = await requestRaw(server.baseUrl, "/", { redirect: "manual", headers: operator() });
    if (rootRes.status >= 300 && rootRes.status < 400) {
      assert.ok(
        rootRes.headers.get("location")?.includes("/overview"),
        `Expected redirect Location to include /overview, got ${rootRes.headers.get("location")}${diag()}`
      );
    } else {
      assert.equal(rootRes.status, 200, `GET / failed with ${rootRes.status}${diag()}`);
      const rootHtml = rootRes.body.toString("utf8");
      assert.ok(
        rootHtml.includes("/overview") || rootHtml.includes("NEXT_REDIRECT"),
        `Expected Next.js SSR root route to reference /overview redirect${diag()}`
      );
    }

    const overviewRes = await requestRaw(server.baseUrl, "/overview", { headers: operator() });
    assert.equal(overviewRes.status, 200, `GET /overview failed${diag()}`);
    assert.ok(overviewRes.body.length > 0);

    const wsRes = await requestRaw(server.baseUrl, "/workspaces/ws-fleet-ops", { headers: operator() });
    assert.equal(wsRes.status, 200, `GET /workspaces/ws-fleet-ops failed${diag()}`);
    assert.ok(wsRes.body.length > 0);

    const projRes = await requestRaw(server.baseUrl, "/projects/contract-settlement", { headers: operator() });
    assert.equal(projRes.status, 200, `GET /projects/contract-settlement failed${diag()}`);
    assert.ok(projRes.body.length > 0);
  });

  it("bootstraps getTestActors() with real Ed25519 CapBAC signatures, cross-company isolation, and utility helpers", async () => {
    const actors = await getTestActors(server.baseUrl);

    assert.equal(actors.executive.actorId, "actor:human:elena_v");
    assert.equal(actors.collaborator.actorId, "actor:human:alex_r");
    assert.equal(actors.developer.actorId, "actor:human:dev_marcus");
    assert.equal(actors.viewer.actorId, "actor:human:viewer_sam");
    assert.equal(actors.agent.actorId, "actor:agent:e2e_file_agent");

    assert.notEqual(actors.crossCompany.companyId, "company-atlas");
    assert.notEqual(actors.crossCompany.companyId, actors.signedTenant.companyId);

    // Verify signedAgent has an authentic Ed25519-signed CapBACAuthorityToken
    const signedToken = actors.signedAgent.tokenObject;
    assert.ok(signedToken, "signedAgent must carry parsed CapBACAuthorityToken");
    assert.equal(signedToken.subjectActorId, "actor:agent:e2e_capbac_bot");
    assert.equal(signedToken.audienceTenantId, actors.signedTenant.companyId);
    assert.equal(signedToken.parentTokenId, actors.signedTenant.rootCapBACToken.tokenId);

    const { signature, ...payloadWithoutSig } = signedToken;
    const isSigValid = verifySignature(
      payloadWithoutSig,
      signature,
      actors.signedTenant.founderPublicKeyHex
    );
    assert.equal(isSigValid, true, "Delegated Ed25519 CapBAC signature must verify cryptographically");

    const hdrs = actorHeaders({
      actorId: actors.signedAgent.actorId,
      companyId: actors.signedAgent.companyId,
      capbacToken: actors.signedAgent.capbacToken,
    });
    assert.equal(hdrs["x-actor-id"], actors.signedAgent.actorId);
    assert.equal(hdrs["x-company-id"], actors.signedAgent.companyId);
    assert.ok(hdrs["x-capbac-token"]);

    // Verify attenuated & tampered helpers + attenuation invariants
    const narrowed = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      { actionPattern: "files:read", constraints: { stateFootprintScope: ["files/proj-a/"] } }
    );
    assert.equal(narrowed.actionPattern, "files:read");
    const { signature: nSig, ...nPayload } = narrowed;
    assert.equal(
      verifySignature(nPayload, nSig, actors.signedTenant.founderPublicKeyHex),
      true
    );

    // Omitted constraints must inherit narrower parent stateFootprintScope instead of widening
    const inheritedChild = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      narrowed,
      actors.signedAgent.actorId
    );
    assert.deepEqual(inheritedChild.constraints.stateFootprintScope, ["files/proj-a/"]);
    const { signature: iSig, ...iPayload } = inheritedChild;
    assert.equal(
      verifySignature(iPayload, iSig, actors.signedTenant.founderPublicKeyHex),
      true
    );

    // Reject actionPattern widening ("*" from "files:read")
    assert.throws(
      () =>
        mintAttenuatedToken(
          actors.signedTenant.founderPrivateKeyHex,
          narrowed,
          actors.signedAgent.actorId,
          { actionPattern: "*" }
        ),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "ERR_UNAUTHORIZED_EXPANSION"
    );

    // Reject validUntil extension past parent expiration
    const extendedValidUntil = new Date(Date.parse(narrowed.validUntil) + 60_000).toISOString();
    assert.throws(
      () =>
        mintAttenuatedToken(
          actors.signedTenant.founderPrivateKeyHex,
          narrowed,
          actors.signedAgent.actorId,
          { validUntil: extendedValidUntil }
        ),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "ERR_UNAUTHORIZED_EXPANSION"
    );

    // Reject stateFootprintScope widening (["files/"] from ["files/proj-a/"])
    assert.throws(
      () =>
        mintAttenuatedToken(
          actors.signedTenant.founderPrivateKeyHex,
          narrowed,
          actors.signedAgent.actorId,
          { constraints: { stateFootprintScope: ["files/"] } }
        ),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "ERR_UNAUTHORIZED_EXPANSION"
    );

    // Reject delegation from a delegationDepth=0 parent token
    const depthZeroToken = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      narrowed,
      actors.signedAgent.actorId,
      { delegationDepth: 0 }
    );
    assert.equal(depthZeroToken.delegationDepth, 0);
    assert.throws(
      () =>
        mintAttenuatedToken(
          actors.signedTenant.founderPrivateKeyHex,
          depthZeroToken,
          actors.signedAgent.actorId,
          { actionPattern: "files:read" }
        ),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "ERR_NON_DELEGABLE_TOKEN"
    );

    // Reject delegationDepth expansion (> parentToken.delegationDepth - 1)
    assert.throws(
      () =>
        mintAttenuatedToken(
          actors.signedTenant.founderPrivateKeyHex,
          narrowed,
          actors.signedAgent.actorId,
          { delegationDepth: narrowed.delegationDepth }
        ),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "ERR_UNAUTHORIZED_EXPANSION"
    );

    // Enforce maxAmount, resourceIds, allowedCounterparties, and undefined-field inheritance
    const constrainedParent = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      actors.signedTenant.rootCapBACToken,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:*",
        constraints: {
          maxAmount: 100,
          resourceIds: ["res-a", "res-b"],
          allowedCounterparties: ["cp-1"],
          stateFootprintScope: ["files/proj-a/"],
        },
      }
    );
    const constrainedChild = mintAttenuatedToken(
      actors.signedTenant.founderPrivateKeyHex,
      constrainedParent,
      actors.signedAgent.actorId,
      {
        actionPattern: "files:read",
        constraints: {
          maxAmount: 50,
          resourceIds: ["res-a"],
          allowedCounterparties: ["cp-1"],
          stateFootprintScope: undefined,
        },
      }
    );
    assert.deepEqual(constrainedChild.constraints.stateFootprintScope, ["files/proj-a/"]);
    assert.throws(
      () =>
        mintAttenuatedToken(
          actors.signedTenant.founderPrivateKeyHex,
          constrainedParent,
          actors.signedAgent.actorId,
          {
            actionPattern: "files:read",
            constraints: {
              maxAmount: 200,
              resourceIds: ["res-a"],
              allowedCounterparties: ["cp-1"],
            },
          }
        ),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "ERR_UNAUTHORIZED_EXPANSION"
    );
    assert.throws(
      () =>
        mintAttenuatedToken(
          actors.signedTenant.founderPrivateKeyHex,
          constrainedParent,
          actors.signedAgent.actorId,
          {
            actionPattern: "files:read",
            constraints: {
              maxAmount: 50,
              resourceIds: ["res-c"],
              allowedCounterparties: ["cp-1"],
            },
          }
        ),
      (err: unknown) =>
        err instanceof Error && (err as { code?: string }).code === "ERR_UNAUTHORIZED_EXPANSION"
    );

    const tampered = tamperToken(narrowed);
    const { signature: tSig, ...tPayload } = tampered.token;
    assert.equal(
      verifySignature(tPayload, tSig, actors.signedTenant.founderPublicKeyHex),
      false
    );

    // Verify sha256Hex matches known NIST test vector for "abc"
    assert.equal(
      sha256Hex("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );

    // Verify uploadMultipart constructs a real HTTP multipart/form-data request without mocking
    const multipartProbe = await uploadMultipart<{ success?: boolean; error?: string }>(
      server.baseUrl,
      "/api/tenants/company-atlas/identity",
      {
        actor: actors.executive,
        fields: { note: "multipart-probe" },
        files: [
          {
            fieldName: "file",
            filename: "probe.bin",
            content: Buffer.from("hello-econara"),
            contentType: "application/octet-stream",
          },
        ],
      }
    );
    // Identity route expects JSON, so receiving a live 400/500 HTTP response confirms real wire roundtrip
    assert.ok(multipartProbe.status >= 400 && multipartProbe.status < 600);
  });

  it("verifies readSSE multiline/EOF/idle-timeout, uploadMultipart 4th-arg options, and case-insensitive header merging", async () => {
    const capturedHeaders: Record<string, string | string[] | undefined> = {};
    const openSockets = new Set<import("node:net").Socket>();

    const probeServer = http.createServer((req, res) => {
      const urlPath = req.url ?? "/";
      if (urlPath === "/sse-multiline-eof") {
        capturedHeaders.sseActor = req.headers["x-actor-id"];
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        });
        res.write("event: multi\ndata: line-1\ndata: line-2\n\n");
        // Final frame intentionally lacks trailing \n\n to verify EOF flush
        res.end("event: eof\ndata: tail-1\ndata: tail-2");
        return;
      }

      if (urlPath === "/sse-idle") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
        });
        res.flushHeaders();
        return;
      }

      if (urlPath === "/echo-headers") {
        capturedHeaders[req.method ?? "GET"] = req.headers["x-actor-id"];
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            method: req.method,
            actorId: req.headers["x-actor-id"] ?? null,
          })
        );
        return;
      }

      if (urlPath === "/upload") {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          const bodyText = Buffer.concat(chunks).toString("utf8");
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              method: req.method,
              actorId: req.headers["x-actor-id"] ?? null,
              extra: req.headers["x-extra"] ?? null,
              hasTimeoutHeader: "timeoutms" in req.headers,
              contentType: req.headers["content-type"] ?? "",
              containsPayload: bodyText.includes("multipart-4th-arg"),
            })
          );
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    probeServer.on("connection", (socket) => {
      openSockets.add(socket);
      socket.once("close", () => openSockets.delete(socket));
    });

    await new Promise<void>((resolve) => {
      probeServer.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const addr = probeServer.address();
      assert.ok(addr && typeof addr === "object");
      const probeUrl = `http://127.0.0.1:${addr.port}`;

      // 1. readSSE multi-line data: joined with "\n", EOF flush without trailing \n\n, and mixed-case header override
      const sseEvents = await readSSE(probeUrl, "/sse-multiline-eof", {
        actor: { actorId: "actor:human:elena_v", companyId: "company-atlas" },
        headers: { "X-Actor-Id": "actor:human:sse_override" },
        timeoutMs: 2_000,
      });
      assert.equal(sseEvents.length, 2);
      assert.equal(sseEvents[0].event, "multi");
      assert.equal(sseEvents[0].rawData, "line-1\nline-2");
      assert.equal(sseEvents[1].event, "eof");
      assert.equal(sseEvents[1].rawData, "tail-1\ntail-2");
      assert.equal(capturedHeaders.sseActor, "actor:human:sse_override");

      // 2. readSSE bounded timeout on completely idle 0-event stream returns [] cleanly without AbortError
      const idleEvents = await readSSE(probeUrl, "/sse-idle", { timeoutMs: 120 });
      assert.deepEqual(idleEvents, []);

      // 3. Case-insensitive header override in requestJson & requestRaw
      const jsonRes = await requestJson<{ actorId: string }>(probeUrl, "/echo-headers", {
        method: "POST",
        actor: { actorId: "actor:human:elena_v", companyId: "company-atlas" },
        headers: { "X-Actor-Id": "actor:human:json_override" },
        body: { ok: true },
      });
      assert.equal(jsonRes.status, 200);
      assert.equal(jsonRes.data?.actorId, "actor:human:json_override");

      const rawRes = await requestRaw(probeUrl, "/echo-headers", {
        method: "GET",
        actor: { actorId: "actor:human:elena_v", companyId: "company-atlas" },
        headers: { "X-Actor-Id": "actor:human:raw_override" },
      });
      assert.equal(rawRes.status, 200);
      assert.equal(
        (JSON.parse(rawRes.body.toString("utf8")) as { actorId: string }).actorId,
        "actor:human:raw_override"
      );

      // 4. uploadMultipart 4th-arg UploadMultipartOptions (spec + options, without leaking timeoutms header)
      const uploadPut = await uploadMultipart<{
        method: string;
        actorId: string;
        extra: string;
        hasTimeoutHeader: boolean;
        contentType: string;
        containsPayload: boolean;
      }>(
        probeUrl,
        "/upload",
        {
          actor: { actorId: "actor:human:elena_v", companyId: "company-atlas" },
          files: [
            {
              fieldName: "file",
              filename: "regression.txt",
              content: Buffer.from("multipart-4th-arg"),
            },
          ],
        },
        {
          method: "PUT",
          headers: { "x-extra": "yes", "X-Actor-Id": "actor:human:upload_override" },
          timeoutMs: 2_500,
        }
      );
      assert.equal(uploadPut.status, 200);
      assert.equal(uploadPut.data?.method, "PUT");
      assert.equal(uploadPut.data?.extra, "yes");
      assert.equal(uploadPut.data?.actorId, "actor:human:upload_override");
      assert.equal(uploadPut.data?.hasTimeoutHeader, false);
      assert.ok(uploadPut.data?.contentType.startsWith("multipart/form-data; boundary="));
      assert.equal(uploadPut.data?.containsPayload, true);

      const uploadTimeoutOnly = await uploadMultipart<{
        method: string;
        hasTimeoutHeader: boolean;
      }>(
        probeUrl,
        "/upload",
        {
          fields: { k: "multipart-4th-arg" },
        },
        { timeoutMs: 2_500 }
      );
      assert.equal(uploadTimeoutOnly.status, 200);
      assert.equal(uploadTimeoutOnly.data?.method, "POST");
      assert.equal(uploadTimeoutOnly.data?.hasTimeoutHeader, false);
    } finally {
      for (const socket of openSockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => probeServer.close(() => resolve()));
    }
  });
});
