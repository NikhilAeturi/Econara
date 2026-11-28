import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { generateKeyPair } from "../../src/lib/crypto/keys";
import {
  ExternalSourceNotImplementedError,
  FileAccessDeniedError,
  FileConflictError,
  FileIntegrityError,
  FileNotFoundError,
  FilePathTraversalError,
  FileRangeError,
  FileTenantIsolationError,
  FileValidationError,
} from "../../src/lib/files/errors";
import { FILE_CAPABILITY_NAMES } from "../../src/lib/files/capabilities";
import { FileService, UnifiedFileService } from "../../src/lib/files/file-service";
import { ensureStandardFileRoles, FileAccessGuard } from "../../src/lib/files/permissions";
import { LocalManagedCASProvider } from "../../src/lib/files/providers/local-cas-provider";
import { getFileService, resetFileServiceCache } from "../../src/lib/files/runtime-files";
import { FileControlPlaneStore, resolveFilesDataDir } from "../../src/lib/files/store";
import { CapBACAttenuator } from "../../src/lib/identity/capbac";
import { Actor } from "../../src/lib/kernel/types";
import { OCCAlertEngine } from "../../src/lib/multiplayer/occ-alerter";
import { ProvisioningEngine } from "../../src/lib/provisioning/provisioning-engine";
import { ManagedCompanyRuntime } from "../../src/lib/runtime/action-runtime";
import { EnterpriseHostRuntime } from "../../src/lib/runtime/host-runtime";
import { RehydrationEngine } from "../../src/lib/runtime/rehydration";
import { assertFootprintDisjoint, StateFootprintTracker } from "../../src/lib/runtime/state-footprint";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}

after(async () => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("Milestone M2 — Unified File Control Plane, CapBAC Security & 5W1H Capabilities", () => {
  // ── Suite 1: Store Persistence, Torn-Write Recovery, Env Precedence & Restart Rehydration (F6) ──
  describe("Suite 1: Store Persistence, Torn-Write Recovery & Rehydration (F6)", () => {
    it("resolves files data dir honoring ECONARA_FILES_DATA_DIR > ECONARA_DATA_DIR > ECONARA_STORAGE_DIR > ECONARA_RUNTIME_STORAGE_DIR", async () => {
      const prev = {
        ECONARA_FILES_DATA_DIR: process.env.ECONARA_FILES_DATA_DIR,
        ECONARA_DATA_DIR: process.env.ECONARA_DATA_DIR,
        ECONARA_STORAGE_DIR: process.env.ECONARA_STORAGE_DIR,
        ECONARA_RUNTIME_STORAGE_DIR: process.env.ECONARA_RUNTIME_STORAGE_DIR,
        ECONARA_FILES_DIR: process.env.ECONARA_FILES_DIR,
      };
      const tmpRoot = await makeTempDir("econara-m2-env-");
      try {
        process.env.ECONARA_FILES_DATA_DIR = path.join(tmpRoot, "explicit-files");
        process.env.ECONARA_DATA_DIR = path.join(tmpRoot, "data");
        process.env.ECONARA_STORAGE_DIR = path.join(tmpRoot, "storage");
        process.env.ECONARA_RUNTIME_STORAGE_DIR = path.join(tmpRoot, "runtime");
        assert.equal(resolveFilesDataDir(), path.resolve(tmpRoot, "explicit-files"));

        resetFileServiceCache();
        const svc = getFileService();
        assert.equal(svc.getBaseDir(), path.resolve(tmpRoot, "explicit-files"));

        delete process.env.ECONARA_FILES_DATA_DIR;
        assert.equal(resolveFilesDataDir(), path.resolve(tmpRoot, "data", "files"));

        delete process.env.ECONARA_DATA_DIR;
        assert.equal(resolveFilesDataDir(), path.resolve(tmpRoot, "storage", "files"));

        delete process.env.ECONARA_STORAGE_DIR;
        assert.equal(resolveFilesDataDir(), path.resolve(tmpRoot, "runtime", "files"));
      } finally {
        for (const [k, v] of Object.entries(prev)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
        resetFileServiceCache();
      }
    });

    it("keeps disk lazy on construction and rehydrates files, folders, versions, shares, graph links, deployments, and torn WAL", async () => {
      const rootDir = await makeTempDir("econara-m2-rehydrate-");
      const storageDir = path.join(rootDir, "runtime");
      const filesDataDir = path.join(rootDir, "files");
      const companyId = "co-m2-persist";

      // Verify lazy disk init: constructor creates zero files on disk
      const rt1 = new ManagedCompanyRuntime(companyId, { storageDir, filesDataDir });
      ensureStandardFileRoles(rt1.identity);
      rt1.enableFileCapabilities();
      await assert.rejects(() => fs.stat(path.join(filesDataDir, "control-plane", companyId)));

      rt1.identity.registerActor({
        actorId: "actor:human:dev_1",
        name: "Dev One",
        category: "human",
        assignedRoles: ["role:developer"],
        trustLevel: "high",
      });
      rt1.identity.registerActor({
        actorId: "actor:human:viewer_1",
        name: "Viewer One",
        category: "human",
        assignedRoles: ["role:logistics:viewer"],
        trustLevel: "medium",
      });
      rt1.ontology.registerUnit({ symbol: "M2U", name: "M2 Test Unit", dimension: "volume", isFractional: false });

      const actorDev = { actorId: "actor:human:dev_1", companyId };
      const scope = {
        level: "project" as const,
        companyId,
        workspaceId: "ws-ops",
        projectId: "proj-core",
      };

      const folder = await rt1.files.createFolder({
        scope,
        name: "Manifests",
        ownerActorId: "actor:human:dev_1",
        actor: actorDev,
      });

      const casFile = await rt1.files.createFile({
        scope,
        parentFolderId: folder.id,
        name: "manifest.csv",
        content: "id,teu\n1,50\n",
        ownerActorId: "actor:human:dev_1",
        actor: actorDev,
      });

      await rt1.files.updateFile(casFile.id, {
        content: "id,teu\n1,50\n2,75\n",
        actorId: "actor:human:dev_1",
        expectedVersion: 1,
        message: "Added row 2",
        actor: actorDev,
      });

      const gitFile = await rt1.files.createFile({
        scope,
        name: "pricing.ts",
        provider: "git_repo",
        repoId: "repo-pricing",
        branch: "main",
        content: "export const fee = 10;",
        commitMessage: "Init pricing",
        ownerActorId: "actor:human:dev_1",
        actor: actorDev,
      });

      const share = rt1.files.shareFile({
        fileId: casFile.id,
        granteeActorId: "actor:human:viewer_1",
        targetProjectId: "proj-other",
        permissions: ["read"],
        grantedByActorId: "actor:human:dev_1",
        actor: actorDev,
      });

      const link = rt1.files.attachGraphLink(
        {
          fileId: casFile.id,
          targetType: "ontology_unit",
          targetId: "M2U",
          relation: "GOVERNED_BY_ONTOLOGY",
          createdByActorId: "actor:human:dev_1",
        },
        { actor: actorDev }
      );

      rt1.files.registerStorageSource(
        {
          id: "src_planned_s3",
          companyId,
          name: "Archive Bucket",
          provider: "s3_compatible",
          credentialRef: "iam:role/econara-archive",
          config: { bucket: "atlas-archive", region: "us-east-1" },
          createdByActorId: "actor:human:dev_1",
        },
        actorDev
      );

      const dep = await rt1.files.promoteDeployment(
        {
          workspaceId: "ws-ops",
          projectId: "proj-core",
          name: "pricing-engine",
          targetEnv: "production",
          sourceFileId: gitFile.id,
          promotedByActorId: "actor:human:dev_1",
        },
        actorDev
      );

      await rt1.close();

      // Simulate crash torn write at tail of files.wal
      const walPath = path.join(filesDataDir, "control-plane", companyId, "files.wal");
      const validWalSize = (await fs.stat(walPath)).size;
      await fs.appendFile(walPath, Buffer.from([0xaa, 0x55, 0xaa, 0x55, 0x00, 0x00, 0x10, 0xde, 0xad]));

      // Reboot into fresh runtime
      const rt2 = new ManagedCompanyRuntime(companyId, { storageDir, filesDataDir });
      ensureStandardFileRoles(rt2.identity);
      rt2.enableFileCapabilities();
      const rehydration = await rt2.rehydrateFromStorage();

      assert.ok((rehydration.filesRehydrated ?? 0) >= 3);
      assert.equal(rehydration.invariantVerified, true);
      assert.equal(rt2.ledger.verifyIntegrity().isValid, true);
      assert.equal((await fs.stat(walPath)).size, validWalSize, "Torn trailing WAL bytes must be truncated");

      const restoredCas = rt2.files.getFile(casFile.id, actorDev);
      assert.equal(restoredCas.version, 2);
      assert.equal(restoredCas.path, "/Manifests/manifest.csv");
      assert.equal(rt2.files.getVersionHistory(casFile.id, actorDev).length, 2);
      assert.equal((await rt2.files.getFileContent(casFile.id, { actor: actorDev })).toString("utf8"), "id,teu\n1,50\n2,75\n");

      const restoredShares = rt2.files.listSharesForFile(casFile.id, actorDev);
      assert.equal(restoredShares.length, 1);
      assert.equal(restoredShares[0].id, share.id);

      const restoredLinks = rt2.files.getGraphLinks(casFile.id, actorDev);
      assert.equal(restoredLinks.length, 1);
      assert.equal(restoredLinks[0].link.id, link.id);
      assert.equal(restoredLinks[0].resolved.targetId, "M2U");

      assert.ok(rt2.files.listStorageSources(actorDev).some((s) => s.id === "src_planned_s3"));
      const restoredDeps = rt2.files.listDeployments("proj-core", actorDev);
      assert.equal(restoredDeps.length, 1);
      assert.equal(restoredDeps[0].id, dep.id);
      const pinCheck = await rt2.deployments.verifyDeploymentPin(dep.id, { gitProvider: rt2.files.getGitProvider() });
      assert.equal(pinCheck.valid, true);

      await rt2.close();
    });

    it("supports WAL compaction into atomic snapshot.json and restores across fresh FileControlPlaneStore", async () => {
      const dir = await makeTempDir("econara-m2-compact-");
      const companyId = "co-compact";
      const store1 = new FileControlPlaneStore(companyId, { baseDir: dir, compactionInterval: 5 });
      const scope = { level: "company" as const, companyId };
      const now = new Date().toISOString();

      for (let i = 1; i <= 7; i++) {
        await store1.putFolder({
          id: `folder_${i}`,
          companyId,
          scope,
          parentFolderId: null,
          path: `/F${i}`,
          name: `F${i}`,
          ownerActorId: "actor:human:a",
          createdByActorType: "human",
          version: 1,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      await store1.close();

      const snapPath = path.join(dir, "control-plane", companyId, "snapshot.json");
      const snapRaw = JSON.parse(await fs.readFile(snapPath, "utf8"));
      assert.equal(snapRaw.folders.length, 7);

      const store2 = new FileControlPlaneStore(companyId, { baseDir: dir });
      await store2.load();
      assert.equal(store2.folders.size, 7);
      await store2.close();
    });
  });

  // ── Suite 2: State Footprint OCC, 5-Writer Concurrency Race & Runtime Events (F8) ──
  describe("Suite 2: State Footprint OCC, Concurrency Race & Runtime Events (F8)", () => {
    let tmpDir: string;
    let rt: ManagedCompanyRuntime;
    let occAlerts: OCCAlertEngine;

    beforeEach(async () => {
      tmpDir = await makeTempDir("econara-m2-occ-");
      rt = new ManagedCompanyRuntime("co-occ", { filesDataDir: tmpDir });
      occAlerts = new OCCAlertEngine({ eventBus: rt.eventBus, scopedBus: rt.hierarchy.scopedEventBus });
      rt.files.setOccAlertEngine(occAlerts);
      ensureStandardFileRoles(rt.identity);
      rt.identity.registerActor({
        actorId: "actor:human:writer",
        name: "Writer",
        category: "human",
        assignedRoles: ["role:developer"],
        trustLevel: "high",
      });
    });

    it("rejects non-integer/non-positive expectedVersion (400), stale expectedVersion (409), and serializes 5 concurrent writers", async () => {
      const actor = { actorId: "actor:human:writer", companyId: "co-occ" };
      const scope = { level: "project" as const, companyId: "co-occ", workspaceId: "ws-1", projectId: "p-1" };

      const created = await rt.files.createFile({
        scope,
        name: "shared.txt",
        content: "v1",
        ownerActorId: "actor:human:writer",
        actor,
      });

      await assert.rejects(
        () => rt.files.updateFile(created.id, { content: "x", actorId: "actor:human:writer", expectedVersion: 0, actor }),
        (err: any) => err instanceof FileValidationError && err.httpStatus === 400
      );

      const results = await Promise.allSettled(
        [1, 2, 3, 4, 5].map((i) =>
          rt.files.updateFile(created.id, {
            content: `writer-${i}`,
            actorId: "actor:human:writer",
            expectedVersion: 1,
            actor,
          })
        )
      );

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      assert.equal(fulfilled.length, 1, "Exactly 1 concurrent writer with expectedVersion=1 must win");
      assert.equal(rejected.length, 4, "Exactly 4 concurrent writers must fail with 409 conflict");

      for (const r of rejected) {
        assert.ok(r.reason instanceof FileConflictError);
        assert.equal(r.reason.httpStatus, 409);
        assert.equal(r.reason.actualVersion, 2);
      }
      assert.equal(occAlerts.getRecentContentions().length, 4);

      const retried = await rt.files.updateFile(created.id, {
        content: "v3-retry",
        actorId: "actor:human:writer",
        expectedVersion: 2,
        actor,
      });
      assert.equal(retried.version, 3);
      await rt.close();
    });

    it("enforces StateFootprintTracker disjointness and emits RuntimeEventBus + ScopedHierarchyEventBus events", async () => {
      const tracker = new StateFootprintTracker();
      tracker.beginOperation("op-1");
      tracker.recordRead("op-1", "files/f1/meta", 1);
      tracker.recordWrite("op-1", "files/f1/head", { before: "a", after: "b" });
      const fp1 = tracker.completeOperation("op-1");

      assert.throws(
        () =>
          assertFootprintDisjoint(
            { readKeys: ["files/f1/meta"], writeKeys: ["files/f1/head"] },
            { readKeys: ["files/f1/head"], writeKeys: [] },
            "op-1",
            "op-2"
          ),
        /State footprint conflict detected/
      );

      assert.doesNotThrow(() =>
        assertFootprintDisjoint(
          { readKeys: ["files/f1/meta"], writeKeys: ["files/f1/head"] },
          { readKeys: ["files/f2/meta"], writeKeys: ["files/f2/head"] },
          "op-1",
          "op-3"
        )
      );
      assert.equal(fp1.writeSet[0], "files/f1/head");

      const fileEvents: any[] = [];
      const deploymentEvents: any[] = [];
      const scopedEvents: any[] = [];
      const ledgerEvents: any[] = [];

      rt.eventBus.onEvent("file_updated", (e) => fileEvents.push(e));
      rt.eventBus.onEvent("deployment_updated", (e) => deploymentEvents.push(e));
      rt.eventBus.onEvent("ledger_block", (e) => ledgerEvents.push(e));
      rt.hierarchy.scopedEventBus.subscribe({ companyId: "co-occ", workspaceId: "ws-1" }, (e) =>
        scopedEvents.push(e)
      );

      const actor = { actorId: "actor:human:writer", companyId: "co-occ" };
      const file = await rt.files.createFile({
        scope: { level: "project", companyId: "co-occ", workspaceId: "ws-1", projectId: "p-1" },
        name: "evt.json",
        content: '{"ok":true}',
        ownerActorId: "actor:human:writer",
        actor,
      });

      await rt.files.promoteDeployment(
        {
          workspaceId: "ws-1",
          projectId: "p-1",
          name: "svc",
          targetEnv: "staging",
          sourceFileId: file.id,
          promotedByActorId: "actor:human:writer",
        },
        actor
      );

      assert.ok(fileEvents.some((e) => e.fileId === file.id && e.action === "created"));
      assert.ok(deploymentEvents.some((e) => e.deployment.sourceFileId === file.id));
      assert.ok(scopedEvents.some((e) => e.type === "scoped_file_updated" && e.payload.fileId === file.id));
      assert.ok(ledgerEvents.length >= 2);
      await rt.close();
    });
  });

  // ── Suite 3: Large Streaming Upload, Range/SHA-256 Download, Lifecycle & 5 Org Views (F9) ──
  describe("Suite 3: Streaming, Range/SHA-256, Lifecycle, Folders & 5 Org Views (F9)", () => {
    it("streams >2.5 MB uploads, verifies SHA-256 & Range 206/416, previews, diffs, and handles 0-byte files", async () => {
      const dir = await makeTempDir("econara-m2-stream-");
      const cas = new LocalManagedCASProvider({ baseDir: dir });
      const svc = new FileService({ companyId: "co-stream", casProvider: cas });
      const scope = { level: "company" as const, companyId: "co-stream" };

      // >2.5 MB multi-chunk Node Readable stream (4-byte aligned)
      const totalSize = 2726296;
      const bigBuf = Buffer.alloc(totalSize);
      for (let i = 0; i + 4 <= bigBuf.length; i += 4) {
        bigBuf.writeUInt32BE(i >>> 0, i);
      }
      const expectedDigest = sha256(bigBuf);

      const chunkSize = 64 * 1024;
      let offset = 0;
      const stream = new Readable({
        read() {
          if (offset >= bigBuf.length) {
            this.push(null);
            return;
          }
          const next = bigBuf.subarray(offset, Math.min(offset + chunkSize, bigBuf.length));
          offset += next.length;
          this.push(next);
        },
      });

      const { file, version } = await svc.createFileWithVersion({
        scope,
        name: "telemetry.bin",
        content: stream,
        expectedSha256: expectedDigest,
        ownerActorId: "actor:human:ops",
      });
      assert.equal(file.sizeBytes, totalSize);
      assert.equal(version.contentSha256, expectedDigest);

      // Range 206 slice
      const rangeRes = await svc.openContentStream(file.id, { range: { start: 100, end: 199 } });
      assert.equal(rangeRes.isPartial, true);
      assert.equal(rangeRes.contentLength, 100);
      const reader = rangeRes.stream.getReader();
      const parts: Buffer[] = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) parts.push(Buffer.from(value));
      }
      assert.equal(Buffer.compare(Buffer.concat(parts), bigBuf.subarray(100, 200)), 0);

      // Invalid range 416
      await assert.rejects(
        () => svc.openContentStream(file.id, { range: { start: totalSize + 10 } }),
        (err: any) => err instanceof FileRangeError && err.httpStatus === 416
      );

      // Binary preview metadata
      const binPreview = await svc.getPreviewMetadata(file.id);
      assert.equal(binPreview.isBinary, true);
      assert.equal(binPreview.isTextPreviewable, false);

      // Expected SHA-256 mismatch -> 422
      await assert.rejects(
        () =>
          svc.createFile({
            scope,
            name: "bad-hash.txt",
            content: "hello",
            expectedSha256: "0".repeat(64),
            ownerActorId: "actor:human:ops",
          }),
        (err: any) => err instanceof FileIntegrityError && err.httpStatus === 422
      );

      // 0-byte file
      const emptyFile = await svc.createFile({
        scope,
        name: "empty.txt",
        content: Buffer.alloc(0),
        ownerActorId: "actor:human:ops",
      });
      assert.equal(emptyFile.sizeBytes, 0);
      assert.equal((await svc.getFileContent(emptyFile.id)).byteLength, 0);
      await assert.rejects(
        () => svc.openContentStream(emptyFile.id, { range: { start: 0, end: 0 } }),
        FileRangeError
      );

      // Text preview & CAS version diff
      const txtFile = await svc.createFile({
        scope,
        name: "notes.md",
        content: "line 1\nline 2\n",
        ownerActorId: "actor:human:ops",
      });
      const updatedTxtFile = await svc.updateFile(txtFile.id, {
        content: "line 1\nline 2 edited\nline 3\n",
        actorId: "actor:human:ops",
        expectedVersion: 1,
      });
      const preview = await svc.getPreviewMetadata(txtFile.id);
      assert.equal(preview.isTextPreviewable, true);
      assert.equal(preview.isBinary, false);
      assert.ok(preview.previewSnippet?.includes("line 2 edited"));

      const diffRes = await svc.getVersionDiff(txtFile.id, { fromVersion: 1, toVersion: 2 });
      assert.equal(diffRes.isBinary, false);
      assert.ok(diffRes.additions >= 2);
      assert.ok(diffRes.patch.includes("+line 2 edited"));

      // Tamper detection on disk CAS object -> FileIntegrityError on stream read
      const hash = updatedTxtFile.providerRef.objectHash!;
      const casObjPath = path.join(dir, "cas", "co-stream", hash.slice(0, 2), hash);
      await fs.writeFile(casObjPath, "TAMPERED_DATA", "utf8");
      await assert.rejects(() => svc.getFileContent(txtFile.id), FileIntegrityError);
    });

    it("enforces folder cycle/uniqueness/cascade, trash guards, dedup-safe hardDelete, and all 5 org views", async () => {
      const dir = await makeTempDir("econara-m2-lifecycle-");
      const cas = new LocalManagedCASProvider({ baseDir: dir });
      const svc = new FileService({ companyId: "co-life", casProvider: cas, storageDir: dir });

      const compScope = { level: "company" as const, companyId: "co-life" };
      const wsScope = { level: "workspace" as const, companyId: "co-life", workspaceId: "ws-a" };
      const projAScope = { level: "project" as const, companyId: "co-life", workspaceId: "ws-a", projectId: "proj-a" };
      const projBScope = { level: "project" as const, companyId: "co-life", workspaceId: "ws-a", projectId: "proj-b" };

      const parentF = await svc.createFolder({ scope: projAScope, name: "RootDir", ownerActorId: "actor:human:u1" });
      const childF = await svc.createFolder({ scope: projAScope, parentFolderId: parentF.id, name: "SubDir", ownerActorId: "actor:human:u1" });

      // Case-insensitive duplicate folder rejected (409)
      await assert.rejects(
        () => svc.createFolder({ scope: projAScope, name: "rootdir", ownerActorId: "actor:human:u1" }),
        FileConflictError
      );

      // Self & descendant cycles rejected (409)
      assert.throws(() => svc.updateFolder(parentF.id, { parentFolderId: parentF.id }), FileConflictError);
      assert.throws(() => svc.updateFolder(parentF.id, { parentFolderId: childF.id }), FileConflictError);

      const f1 = await svc.createFile({
        scope: projAScope,
        parentFolderId: childF.id,
        name: "spec.md",
        content: "identical-blob-content",
        ownerActorId: "actor:human:u1",
      });
      assert.equal(f1.path, "/RootDir/SubDir/spec.md");

      // Rename parent folder cascades paths to descendant folder and file
      svc.updateFolder(parentF.id, { name: "RenamedRoot", actorId: "actor:human:u1" });
      assert.equal(svc.getFolder(childF.id).path, "/RenamedRoot/SubDir");
      assert.equal(svc.getFile(f1.id).path, "/RenamedRoot/SubDir/spec.md");

      // Cross-scope copy shares same CAS blob hash
      const fCopy = await svc.copyFile(f1.id, {
        targetFolderId: null,
        targetScope: projBScope,
        newName: "spec-copy.md",
        actorId: "actor:human:u1",
      });
      assert.equal(fCopy.providerRef.objectHash, f1.providerRef.objectHash);

      const genFile = await svc.createFile({
        scope: wsScope,
        name: "build.tar",
        category: "artifact",
        isGeneratedOutput: true,
        content: "artifact-bytes",
        ownerActorId: "actor:agent:bot",
      });

      const compFile = await svc.createFile({
        scope: compScope,
        name: "handbook.md",
        category: "document",
        content: "company handbook",
        ownerActorId: "actor:human:u1",
      });

      svc.shareFile({
        fileId: f1.id,
        granteeActorId: "actor:human:u2",
        targetProjectId: "proj-b",
        permissions: ["read"],
        grantedByActorId: "actor:human:u1",
      });

      // 5 Org views
      assert.equal(svc.listFiles({ scope: compScope, view: "all" }).length, 4);
      assert.equal(svc.listFiles({ scope: compScope, view: "workspaces_tree" }).length, 3);
      assert.equal(svc.listFiles({ scope: compScope, view: "generated_outputs" }).length, 1);
      assert.equal(svc.listFiles({ scope: projBScope, view: "shared_with_me", actorId: "actor:human:u2" }).length, 1);
      assert.equal(svc.listFiles({ scope: projBScope, view: "shared_with_me", actorId: "actor:human:u3" }).length, 0);
      assert.equal(svc.listFiles({ scope: compScope, view: "trash" }).length, 0);
      assert.ok(compFile.id && genFile.id);

      // Trash guards: cannot edit, share, copy, or hard-delete active/trashed inappropriately
      await assert.rejects(() => svc.hardDeleteFile(f1.id, "actor:human:u1"), FileConflictError);
      svc.deleteFile(f1.id, "actor:human:u1");
      assert.equal(svc.listFiles({ scope: compScope, view: "trash" }).length, 1);

      await assert.rejects(
        () => svc.updateFile(f1.id, { content: "nope", actorId: "actor:human:u1" }),
        FileConflictError
      );
      assert.throws(
        () => svc.shareFile({ fileId: f1.id, granteeActorId: "actor:human:u3", permissions: ["read"], grantedByActorId: "actor:human:u1" }),
        FileConflictError
      );
      await assert.rejects(() => svc.copyFile(f1.id, null, "actor:human:u1"), FileConflictError);

      // Restore then delete & hardDelete: dedup-safe CAS GC must keep blob while fCopy still references it
      const restored = svc.restoreFile(f1.id, "actor:human:u1");
      assert.equal(restored.deletedAt, null);
      assert.equal(svc.getVersionHistory(f1.id).length, 1);

      svc.deleteFile(f1.id, "actor:human:u1");
      await svc.hardDeleteFile(f1.id, "actor:human:u1");
      assert.throws(() => svc.getFile(f1.id), FileNotFoundError);
      assert.equal((await svc.getFileContent(fCopy.id)).toString("utf8"), "identical-blob-content");

      // Delete fCopy too -> CAS blob ref-count hits 0 and is GC'd
      const sharedHash = fCopy.providerRef.objectHash!;
      svc.deleteFile(fCopy.id, "actor:human:u1");
      await svc.hardDeleteFile(fCopy.id, "actor:human:u1");
      assert.equal((await cas.headObject("co-life", sharedHash)).exists, false);

      await svc.close();
    });
  });

  // ── Suite 4: Git Branch Isolation vs deployments:promote & Planned Connectors (F2, F3, F4) ──
  describe("Suite 4: Git Branch Isolation vs deployments:promote & Planned Connectors (F2, F3, F4)", () => {
    it("isolates working-branch Git edits from active production deployments and fails closed on planned providers", async () => {
      const dir = await makeTempDir("econara-m2-git-deploy-");
      const rt = new ManagedCompanyRuntime("co-deploy", { filesDataDir: dir });
      ensureStandardFileRoles(rt.identity);
      rt.identity.registerActor({
        actorId: "actor:human:dev",
        name: "Dev",
        category: "human",
        assignedRoles: ["role:developer"],
        trustLevel: "high",
      });
      const actor = { actorId: "actor:human:dev", companyId: "co-deploy" };
      const scope = { level: "project" as const, companyId: "co-deploy", workspaceId: "ws-1", projectId: "proj-1" };

      // Blank commitMessage rejected (400)
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "heuristic.ts",
            provider: "git_repo",
            repoId: "repo-heuristics",
            branch: "main",
            commitMessage: "   ",
            content: "export const v = 1;",
            ownerActorId: "actor:human:dev",
            actor,
          }),
        (err: any) => err instanceof FileValidationError && err.httpStatus === 400
      );

      // Commit v1 on main
      const v1Node = await rt.files.createFile({
        scope,
        name: "heuristic.ts",
        provider: "git_repo",
        repoId: "repo-heuristics",
        branch: "main",
        commitMessage: "v1 heuristic",
        content: "export const multiplier = 1.0;",
        ownerActorId: "actor:human:dev",
        actor,
      });

      // Promote v1 to production
      const dep1 = await rt.files.promoteDeployment(
        {
          workspaceId: "ws-1",
          projectId: "proj-1",
          name: "pricing-heuristic",
          targetEnv: "production",
          sourceFileId: v1Node.id,
          promotedByActorId: "actor:human:dev",
        },
        actor
      );
      assert.equal(dep1.status, "active");
      assert.equal(dep1.pinnedCommitOid, v1Node.providerRef.commitOid);

      // Edit file on feature branch -> MUST NOT alter active production deployment
      const v2Node = await rt.files.updateFile(v1Node.id, {
        branch: "feature/v2",
        content: "export const multiplier = 2.5;",
        commitMessage: "Experimental v2",
        actorId: "actor:human:dev",
        expectedVersion: 1,
        actor,
      });
      assert.equal(v2Node.providerRef.branch, "feature/v2");
      assert.notEqual(v2Node.providerRef.commitOid, dep1.pinnedCommitOid);

      const activeAfterBranchEdit = rt.deployments.getActiveDeployment("proj-1", "production", "pricing-heuristic")!;
      assert.equal(activeAfterBranchEdit.id, dep1.id);
      assert.equal(activeAfterBranchEdit.pinnedCommitOid, dep1.pinnedCommitOid);
      assert.equal(
        (await rt.deployments.verifyDeploymentPin(dep1.id, { gitProvider: rt.files.getGitProvider() })).valid,
        true
      );

      const diff = await rt.files.getVersionDiff(v1Node.id, { fromVersion: 1, toVersion: 2, actor });
      assert.ok(diff.patch.includes("-export const multiplier = 1.0;"));
      assert.ok(diff.patch.includes("+export const multiplier = 2.5;"));

      // Explicit deployments:promote advances active production deployment & supersedes dep1
      const dep2 = await rt.files.promoteDeployment(
        {
          workspaceId: "ws-1",
          projectId: "proj-1",
          name: "pricing-heuristic",
          targetEnv: "production",
          sourceFileId: v1Node.id,
          promotedByActorId: "actor:human:dev",
        },
        actor
      );
      assert.equal(dep2.status, "active");
      assert.equal(dep2.pinnedCommitOid, v2Node.providerRef.commitOid);
      assert.equal(rt.deployments.getDeployment(dep1.id)?.status, "superseded");

      // Rollback restores dep1 tuple
      const rolled = rt.deployments.rollbackDeployment(dep2.id, "actor:human:dev");
      assert.equal(rolled.pinnedCommitOid, dep1.pinnedCommitOid);

      // Planned external providers fail closed with 501
      const s3Src = rt.files.registerStorageSource(
        {
          id: "src_s3_planned",
          companyId: "co-deploy",
          name: "S3 Planned",
          provider: "s3_compatible",
          credentialRef: "env:AWS_ROLE",
          config: { bucket: "b" },
          createdByActorId: "actor:human:dev",
        },
        actor
      );
      assert.equal(s3Src.implementationStatus, "planned");

      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "cloud.txt",
            provider: "s3_compatible",
            sourceId: s3Src.id,
            content: "x",
            ownerActorId: "actor:human:dev",
            actor,
          }),
        (err: any) => err instanceof ExternalSourceNotImplementedError && err.httpStatus === 501
      );

      await rt.close();
    });
  });

  // ── Suite 5: Multi-Tenant Isolation, RoleGraph, Ed25519 CapBAC, Shares & Traversal (F7) ──
  describe("Suite 5: Multi-Tenant Isolation, RoleGraph, Ed25519 CapBAC, Shares & Traversal (F7)", () => {
    it("enforces fail-closed auth, tenant boundaries, RoleGraph denials, Ed25519 CapBAC attenuation/revocation, share grants, and traversal guards", async () => {
      const dir = await makeTempDir("econara-m2-sec-");
      const rt = new ManagedCompanyRuntime("co-sec", { filesDataDir: dir });
      ensureStandardFileRoles(rt.identity);

      // Define a role with explicit deniedActions taking precedence over "*"
      rt.identity.defineRole({
        roleId: "role:custom:no_delete",
        displayName: "No Delete Role",
        description: "Wildcard except delete",
        inheritsFrom: [],
        permittedActions: ["*"],
        deniedActions: ["files:delete"],
      });

      const founderKeys = generateKeyPair();
      const agentKeys = generateKeyPair();
      const rivalKeys = generateKeyPair();

      rt.identity.registerActor({
        actorId: "actor:human:exec",
        name: "Exec",
        category: "human",
        assignedRoles: ["role:executive:board_member", "role:admin"],
        trustLevel: "autonomous",
      });
      rt.identity.bindKey("actor:human:exec", {
        keyId: "key-exec-1",
        publicKeyHex: founderKeys.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      rt.identity.registerActor({
        actorId: "actor:human:collab",
        name: "Collaborator",
        category: "human",
        assignedRoles: ["role:finance:treasury_director"],
        trustLevel: "autonomous",
      });
      rt.identity.registerActor({
        actorId: "actor:agent:sup_bot",
        name: "Supervised Bot",
        category: "agent",
        assignedRoles: ["role:logistics:dispatcher"],
        trustLevel: "supervised",
      });
      rt.identity.registerActor({
        actorId: "actor:human:viewer",
        name: "Viewer",
        category: "human",
        assignedRoles: ["role:logistics:viewer"],
        trustLevel: "medium",
      });
      rt.identity.registerActor({
        actorId: "actor:human:nodelete",
        name: "NoDelete",
        category: "human",
        assignedRoles: ["role:custom:no_delete"],
        trustLevel: "high",
      });
      rt.identity.registerActor({
        actorId: "actor:agent:cap_bot",
        name: "CapBAC Bot",
        category: "agent",
        assignedRoles: ["role:executive:board_member"],
        trustLevel: "autonomous",
      });
      rt.identity.bindKey("actor:agent:cap_bot", {
        keyId: "key-capbot-1",
        publicKeyHex: agentKeys.publicKey,
        purpose: "delegation",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      const scope = { level: "project" as const, companyId: "co-sec", workspaceId: "ws-1", projectId: "proj-1" };
      const execCtx = { actorId: "actor:human:exec", companyId: "co-sec" };
      const collabCtx = { actorId: "actor:human:collab", companyId: "co-sec" };
      const agentCtx = { actorId: "actor:agent:sup_bot", companyId: "co-sec" };
      const viewerCtx = { actorId: "actor:human:viewer", companyId: "co-sec" };
      const noDelCtx = { actorId: "actor:human:nodelete", companyId: "co-sec" };

      // 1. Missing / unregistered actor -> fail-closed 403
      await assert.rejects(
        () => rt.files.createFile({ scope, name: "anon.txt", content: "x", ownerActorId: "anon" }),
        FileAccessDeniedError
      );
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "ghost.txt",
            content: "x",
            ownerActorId: "actor:human:ghost",
            actor: { actorId: "actor:human:ghost", companyId: "co-sec" },
          }),
        FileAccessDeniedError
      );

      // 2. Cross-tenant isolation -> 403 FileTenantIsolationError
      await assert.rejects(
        () =>
          rt.files.createFile({
            companyId: "co-rival",
            scope: { level: "company", companyId: "co-rival" },
            name: "x.txt",
            content: "x",
            ownerActorId: "actor:human:exec",
            actor: execCtx,
          }),
        FileTenantIsolationError
      );

      // 3. Path traversal -> 400 FilePathTraversalError
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "../etc/passwd",
            content: "x",
            ownerActorId: "actor:human:exec",
            actor: execCtx,
          }),
        FilePathTraversalError
      );

      // 4. Collaborator & supervised agent can create/edit; neither can deployments:promote (403)
      const f = await rt.files.createFile({
        scope,
        name: "settlement.json",
        content: '{"v":1}',
        ownerActorId: "actor:human:collab",
        actor: collabCtx,
      });
      await rt.files.updateFile(f.id, {
        content: '{"v":2}',
        actorId: "actor:agent:sup_bot",
        expectedVersion: 1,
        actor: agentCtx,
      });
      await assert.rejects(
        () =>
          rt.files.promoteDeployment(
            {
              workspaceId: "ws-1",
              projectId: "proj-1",
              name: "prod-app",
              targetEnv: "production",
              sourceFileId: f.id,
              promotedByActorId: "actor:human:collab",
            },
            collabCtx
          ),
        FileAccessDeniedError
      );

      // 5. RoleGraph explicit deniedActions overrides "*"
      assert.throws(() => rt.files.deleteFile(f.id, "actor:human:nodelete", { actor: noDelCtx }), FileAccessDeniedError);

      // 6. Viewer denied unshared reads, writes, links, and promote; granted via FileShareGrant, then revoked/expired
      assert.throws(() => rt.files.getFile(f.id, viewerCtx), FileAccessDeniedError);
      assert.throws(() => rt.files.deleteFile(f.id, "actor:human:viewer", { actor: viewerCtx }), FileAccessDeniedError);

      const expiredGrant = rt.files.shareFile({
        fileId: f.id,
        granteeActorId: "actor:human:viewer",
        targetProjectId: "proj-other",
        permissions: ["read"],
        grantedByActorId: "actor:human:collab",
        expiresAt: new Date(Date.now() - 5000).toISOString(),
        actor: collabCtx,
      });
      assert.ok(expiredGrant.id);
      assert.throws(() => rt.files.getFile(f.id, viewerCtx), FileAccessDeniedError);

      const activeGrant = rt.files.shareFile({
        fileId: f.id,
        granteeActorId: "actor:human:viewer",
        targetProjectId: "proj-other",
        permissions: ["read"],
        grantedByActorId: "actor:human:collab",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        actor: collabCtx,
      });
      assert.equal(rt.files.getFile(f.id, viewerCtx).id, f.id);
      assert.equal(
        rt.files.listFiles({
          scope: { level: "project", companyId: "co-sec", workspaceId: "ws-1", projectId: "proj-other" },
          view: "shared_with_me",
          actor: viewerCtx,
        }).length,
        1
      );

      // Instant revocation
      rt.files.revokeShare(activeGrant.id, "actor:human:collab", { actor: collabCtx });
      assert.throws(() => rt.files.getFile(f.id, viewerCtx), FileAccessDeniedError);

      // 7. Ed25519 CapBAC tokens: root, delegated, intersection cap, tampered, NaN timestamp, footprint scope, revocation
      const now = Date.now();
      const rootToken = rt.identity.issueCapBACToken(founderKeys.privateKey, {
        issuerActorId: "actor:human:exec",
        issuerKeyId: "key-exec-1",
        subjectActorId: "actor:agent:cap_bot",
        audienceTenantId: "co-sec",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/"] },
        validFrom: new Date(now - 5000).toISOString(),
        validUntil: new Date(now + 300_000).toISOString(),
        delegationDepth: 1,
      });

      const base64Token = Buffer.from(JSON.stringify(rootToken), "utf8").toString("base64url");
      const botFile = await rt.files.createFile({
        scope,
        name: "bot-output.json",
        content: '{"ok":true}',
        isGeneratedOutput: true,
        ownerActorId: "actor:agent:cap_bot",
        actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: base64Token },
      });
      assert.equal(botFile.isGeneratedOutput, true);

      // Attenuated read-only token acts as intersection cap even though cap_bot has board_member role
      const readOnlyToken = rt.identity.issueCapBACToken(founderKeys.privateKey, {
        issuerActorId: "actor:human:exec",
        issuerKeyId: "key-exec-1",
        subjectActorId: "actor:agent:cap_bot",
        audienceTenantId: "co-sec",
        actionPattern: "files:read",
        constraints: { stateFootprintScope: ["files/"] },
        validFrom: new Date(now - 5000).toISOString(),
        validUntil: new Date(now + 300_000).toISOString(),
        delegationDepth: 0,
      });
      assert.equal(
        rt.files.getFile(botFile.id, {
          actorId: "actor:agent:cap_bot",
          companyId: "co-sec",
          capbacToken: readOnlyToken,
        }).id,
        botFile.id
      );
      await assert.rejects(
        () =>
          rt.files.updateFile(botFile.id, {
            content: "blocked",
            actorId: "actor:agent:cap_bot",
            actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: readOnlyToken },
          }),
        FileAccessDeniedError
      );

      // delegationDepth: 0 cannot be delegated
      assert.throws(() =>
        rt.identity.delegateCapBACToken(agentKeys.privateKey, readOnlyToken, "actor:agent:sup_bot", {})
      );

      // Narrow stateFootprintScope blocks out-of-scope write
      const narrowScopeToken = rt.identity.issueCapBACToken(founderKeys.privateKey, {
        issuerActorId: "actor:human:exec",
        issuerKeyId: "key-exec-1",
        subjectActorId: "actor:agent:cap_bot",
        audienceTenantId: "co-sec",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/other-project-only/"] },
        validFrom: new Date(now - 5000).toISOString(),
        validUntil: new Date(now + 300_000).toISOString(),
        delegationDepth: 0,
      });
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "blocked.txt",
            content: "x",
            ownerActorId: "actor:agent:cap_bot",
            actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: narrowScopeToken },
          }),
        FileAccessDeniedError
      );

      // Tampered signature rejected
      const tampered = { ...rootToken, actionPattern: "*" };
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "tamper.txt",
            content: "x",
            ownerActorId: "actor:agent:cap_bot",
            actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: tampered },
          }),
        FileAccessDeniedError
      );

      // NaN timestamp bypass closed by FileAccessGuard
      const nanToken = CapBACAttenuator.mintToken(founderKeys.privateKey, {
        issuerActorId: "actor:human:exec",
        issuerKeyId: "key-exec-1",
        subjectActorId: "actor:agent:cap_bot",
        audienceTenantId: "co-sec",
        actionPattern: "files:*",
        constraints: {},
        validFrom: "not-a-date",
        validUntil: "also-not-a-date",
        delegationDepth: 0,
      });
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "nan.txt",
            content: "x",
            ownerActorId: "actor:agent:cap_bot",
            actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: nanToken },
          }),
        FileAccessDeniedError
      );

      // Expired (>300s drift) token rejected
      const expiredToken = rt.identity.issueCapBACToken(founderKeys.privateKey, {
        issuerActorId: "actor:human:exec",
        issuerKeyId: "key-exec-1",
        subjectActorId: "actor:agent:cap_bot",
        audienceTenantId: "co-sec",
        actionPattern: "files:*",
        constraints: {},
        validFrom: new Date(now - 900_000).toISOString(),
        validUntil: new Date(now - 400_000).toISOString(),
        delegationDepth: 0,
      });
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "exp.txt",
            content: "x",
            ownerActorId: "actor:agent:cap_bot",
            actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: expiredToken },
          }),
        FileAccessDeniedError
      );

      // Mismatched issuerKeyId rejected (no keys[0] fallback)
      const wrongKeyToken = CapBACAttenuator.mintToken(founderKeys.privateKey, {
        issuerActorId: "actor:human:exec",
        issuerKeyId: "non-existent-key",
        subjectActorId: "actor:agent:cap_bot",
        audienceTenantId: "co-sec",
        actionPattern: "files:*",
        constraints: {},
        validFrom: new Date(now - 5000).toISOString(),
        validUntil: new Date(now + 300_000).toISOString(),
        delegationDepth: 0,
      });
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "wrongkey.txt",
            content: "x",
            ownerActorId: "actor:agent:cap_bot",
            actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: wrongKeyToken },
          }),
        FileAccessDeniedError
      );

      // Parent token revocation cascades to child delegated token
      const childToken = rt.identity.delegateCapBACToken(
        agentKeys.privateKey,
        rootToken,
        "actor:agent:sup_bot",
        { stateFootprintScope: ["files/"] },
        undefined,
        "key-capbot-1"
      );
      rt.identity.revokeToken(rootToken.tokenId, "actor:human:exec", "compromised");
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "revoked-parent.txt",
            content: "x",
            ownerActorId: "actor:agent:sup_bot",
            actor: { actorId: "actor:agent:sup_bot", companyId: "co-sec", capbacToken: childToken },
          }),
        FileAccessDeniedError
      );

      // Cross-company forged token rejected
      const crossTenantToken = CapBACAttenuator.mintToken(rivalKeys.privateKey, {
        issuerActorId: "actor:human:exec",
        issuerKeyId: "key-exec-1",
        subjectActorId: "actor:agent:cap_bot",
        audienceTenantId: "co-rival",
        actionPattern: "files:*",
        constraints: {},
        validFrom: new Date(now - 5000).toISOString(),
        validUntil: new Date(now + 300_000).toISOString(),
        delegationDepth: 0,
      });
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "xtenant.txt",
            content: "x",
            ownerActorId: "actor:agent:cap_bot",
            actor: { actorId: "actor:agent:cap_bot", companyId: "co-sec", capbacToken: crossTenantToken },
          }),
        FileTenantIsolationError
      );

      await rt.close();
    });
  });

  // ── Suite 6: 5W1H+Which Capabilities, Execution & Compliance Audit Trail (F7, F8) ──
  describe("Suite 6: 5W1H+Which Capabilities & Compliance Audit Trail (F7, F8)", () => {
    it("keeps standalone ManagedCompanyRuntime actions empty while registering all 12 5W1H capabilities on wired & provisioned runtimes", async () => {
      // Standalone runtime must preserve 0 initial actions (required by existing E2E tests)
      const standalone = new ManagedCompanyRuntime("co-standalone");
      assert.equal(standalone.listActions().length, 0);

      const tmpDir = await makeTempDir("econara-m2-cap-");
      const host = new EnterpriseHostRuntime({ baseStorageDir: path.join(tmpDir, "runtime") });
      const prov = new ProvisioningEngine(host);
      const provisioned = await prov.provisionTenant({
        companyId: "co-prov-m2",
        companyName: "Provisioned M2 Corp",
        industry: "logistics",
        founder: { name: "Founder", email: "f@m2.test", actorId: "actor:human:founder_m2" },
      });
      const provRt = host.requireTenant(provisioned.companyId);
      ensureStandardFileRoles(provRt.identity);
      provRt.enableFileCapabilities();
      provRt.files.configureProvidersSync({ baseDir: path.join(tmpDir, "files") });

      for (const capName of FILE_CAPABILITY_NAMES) {
        const cap = provRt.capabilities.getCapability(capName);
        assert.ok(cap, `Expected capability "${capName}" to be registered`);
        assert.ok(cap.fiveWOneH?.who && cap.fiveWOneH?.what && cap.fiveWOneH?.when && cap.fiveWOneH?.where && cap.fiveWOneH?.why && cap.fiveWOneH?.how && cap.fiveWOneH?.which);
        assert.equal(typeof (cap as any).stateFootprint, "function");
      }

      const actor: Actor = {
        id: provisioned.founderActorId,
        type: "human",
        name: "Founder",
        companyId: provisioned.companyId,
        roles: ["role:executive:board_member"],
      };
      const scope = {
        level: "project" as const,
        companyId: provisioned.companyId,
        workspaceId: provisioned.workspaceId,
        projectId: `proj-${provisioned.companyId}-dispatch`,
      };

      const createOp = await provRt.executeOperation("files:create", actor, {
        scope,
        name: "contract.json",
        content: '{"sla":"99.99%"}',
      });
      assert.equal(createOp.state, "verified");
      assert.ok(createOp.evidence.length >= 1);
      const fileId = (createOp.output as any).file.id as string;
      const createdHash = (createOp.output as any).file.providerRef.objectHash as string;
      assert.equal((await provRt.files.getCasProvider()!.headObject(provisioned.companyId, createdHash)).exists, true);
      assert.equal(provRt.files.getCasProvider()!.getBaseDir(), path.resolve(tmpDir, "files"));

      const readOp = await provRt.executeOperation("files:read", actor, {
        fileId,
        includeContent: true,
      });
      assert.equal(readOp.state, "verified");

      const updateOp = await provRt.executeOperation("files:update", actor, {
        fileId,
        content: '{"sla":"99.999%"}',
        expectedVersion: 1,
      });
      assert.equal(updateOp.state, "verified");

      const renameOp = await provRt.executeOperation("files:rename", actor, {
        fileId,
        name: "contract-final.json",
        expectedVersion: 2,
      });
      assert.equal(renameOp.state, "verified");

      const linkOp = await provRt.executeOperation("files:link_graph", actor, {
        fileId,
        targetType: "capability",
        targetId: "files:create",
        relation: "GENERATED_BY_CAPABILITY",
      });
      assert.equal(linkOp.state, "verified");

      const promoteOp = await provRt.executeOperation("deployments:promote", actor, {
        workspaceId: scope.workspaceId,
        projectId: scope.projectId,
        name: "sla-policy",
        targetEnv: "production",
        sourceFileId: fileId,
      });
      assert.equal(promoteOp.state, "verified");
      assert.equal(promoteOp.evidence[0]?.type, "deployment_pin_receipt");

      const delOp = await provRt.executeOperation("files:delete", actor, { fileId });
      assert.equal(delOp.state, "verified");

      const restoreOp = await provRt.executeOperation("files:restore", actor, { fileId });
      assert.equal(restoreOp.state, "verified");

      assert.ok(provRt.compliance.getAccessLogs().length >= 8);
      assert.ok(provRt.files.listAudits(fileId).length >= 6);
      assert.equal(provRt.ledger.verifyIntegrity().isValid, true);

      await host.close();
    });
  });

  // ── Suite 7: Iteration 2 Security, Durability & Concurrency Regressions (BUG-1..BUG-9, Findings 1..3) ──
  describe("Suite 7: Iteration 2 Remediations & Regression Coverage", () => {
    it("BUG-1: blocks forged parentTokenId self-escalation and verifies multi-hop tokenChain / registered lineage", async () => {
      const dir = await makeTempDir("econara-m2-bug1-");
      const rt = new ManagedCompanyRuntime("co-bug1", { filesDataDir: dir });
      ensureStandardFileRoles(rt.identity);

      const execKeys = generateKeyPair();
      const zeroKeys = generateKeyPair();
      const collabKeys = generateKeyPair();
      const auditorKeys = generateKeyPair();
      const subAgentKeys = generateKeyPair();

      rt.identity.registerActor({
        actorId: "actor:human:exec_b1",
        name: "Exec",
        category: "human",
        assignedRoles: ["role:executive:board_member"],
        trustLevel: "autonomous",
      });
      rt.identity.bindKey("actor:human:exec_b1", {
        keyId: "key-exec-b1",
        publicKeyHex: execKeys.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      rt.identity.registerActor({
        actorId: "actor:agent:zero_b1",
        name: "ZeroRoleAgent",
        category: "agent",
        assignedRoles: [],
        trustLevel: "autonomous",
      });
      rt.identity.bindKey("actor:agent:zero_b1", {
        keyId: "key-zero-b1",
        publicKeyHex: zeroKeys.publicKey,
        purpose: "delegation",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      rt.identity.registerActor({
        actorId: "actor:agent:sub_b1",
        name: "SubZeroAgent",
        category: "agent",
        assignedRoles: [],
        trustLevel: "autonomous",
      });
      rt.identity.bindKey("actor:agent:sub_b1", {
        keyId: "key-sub-b1",
        publicKeyHex: subAgentKeys.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      rt.identity.registerActor({
        actorId: "actor:human:collab_b1",
        name: "Collab",
        category: "human",
        assignedRoles: ["role:finance:treasury_director"],
        trustLevel: "high",
      });
      rt.identity.bindKey("actor:human:collab_b1", {
        keyId: "key-collab-b1",
        publicKeyHex: collabKeys.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      rt.identity.registerActor({
        actorId: "actor:human:auditor_b1",
        name: "Auditor",
        category: "human",
        assignedRoles: ["role:audit:internal_auditor"],
        trustLevel: "medium",
      });
      rt.identity.bindKey("actor:human:auditor_b1", {
        keyId: "key-auditor-b1",
        publicKeyHex: auditorKeys.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      const scope = { level: "project" as const, companyId: "co-bug1", workspaceId: "ws-1", projectId: "proj-1" };
      const now = Date.now();
      const validFrom = new Date(now - 5000).toISOString();
      const validUntil = new Date(now + 300_000).toISOString();

      const seedFile = await rt.files.createFile({
        scope,
        name: "seed.txt",
        content: "seed",
        ownerActorId: "actor:human:exec_b1",
        actor: { actorId: "actor:human:exec_b1", companyId: "co-bug1" },
      });

      // 1. Zero-role actor self-minting token with forged parentTokenId -> 403
      const forgedZeroToken = CapBACAttenuator.mintToken(zeroKeys.privateKey, {
        issuerActorId: "actor:agent:zero_b1",
        issuerKeyId: "key-zero-b1",
        subjectActorId: "actor:agent:zero_b1",
        audienceTenantId: "co-bug1",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/"] },
        validFrom,
        validUntil,
        delegationDepth: 0,
        parentTokenId: "forged-root-001",
      });
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "forged-zero.txt",
            content: "pwn",
            ownerActorId: "actor:agent:zero_b1",
            actor: { actorId: "actor:agent:zero_b1", companyId: "co-bug1", capbacToken: forgedZeroToken },
          }),
        FileAccessDeniedError
      );

      // 2. Collaborator forging parentTokenId to mint deployments:promote -> 403
      const forgedCollabDeployToken = CapBACAttenuator.mintToken(collabKeys.privateKey, {
        issuerActorId: "actor:human:collab_b1",
        issuerKeyId: "key-collab-b1",
        subjectActorId: "actor:human:collab_b1",
        audienceTenantId: "co-bug1",
        actionPattern: "deployments:promote",
        constraints: {},
        validFrom,
        validUntil,
        delegationDepth: 0,
        parentTokenId: "forged-deploy-002",
      });
      await assert.rejects(
        () =>
          rt.files.promoteDeployment(
            {
              workspaceId: "ws-1",
              projectId: "proj-1",
              name: "evil-prod",
              targetEnv: "production",
              sourceFileId: seedFile.id,
              promotedByActorId: "actor:human:collab_b1",
            },
            { actorId: "actor:human:collab_b1", companyId: "co-bug1", capbacToken: forgedCollabDeployToken }
          ),
        FileAccessDeniedError
      );

      // 3. Read-only auditor forging parentTokenId to mint files:delete -> 403
      const forgedAuditorDeleteToken = CapBACAttenuator.mintToken(auditorKeys.privateKey, {
        issuerActorId: "actor:human:auditor_b1",
        issuerKeyId: "key-auditor-b1",
        subjectActorId: "actor:human:auditor_b1",
        audienceTenantId: "co-bug1",
        actionPattern: "files:delete",
        constraints: {},
        validFrom,
        validUntil,
        delegationDepth: 0,
        parentTokenId: "forged-audit-003",
      });
      assert.throws(
        () =>
          rt.files.deleteFile(seedFile.id, "actor:human:auditor_b1", {
            actor: { actorId: "actor:human:auditor_b1", companyId: "co-bug1", capbacToken: forgedAuditorDeleteToken },
          }),
        FileAccessDeniedError
      );

      // 4. Legitimate multi-hop delegation: exec -> zero_b1 (depth 2) -> sub_b1 (depth 1) with tokenChain
      const rootExecToZero = rt.identity.issueCapBACToken(execKeys.privateKey, {
        issuerActorId: "actor:human:exec_b1",
        issuerKeyId: "key-exec-b1",
        subjectActorId: "actor:agent:zero_b1",
        audienceTenantId: "co-bug1",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/proj-1"] },
        validFrom,
        validUntil,
        delegationDepth: 2,
      });
      const zeroToSub = rt.identity.delegateCapBACToken(
        zeroKeys.privateKey,
        rootExecToZero,
        "actor:agent:sub_b1",
        { stateFootprintScope: ["files/proj-1"] },
        validUntil,
        "key-zero-b1"
      );

      const legitDelegated = await rt.files.createFile({
        scope,
        name: "delegated-ok.txt",
        content: "authorized-chain",
        ownerActorId: "actor:agent:sub_b1",
        actor: {
          actorId: "actor:agent:sub_b1",
          companyId: "co-bug1",
          capbacToken: zeroToSub,
          tokenChain: [rootExecToZero],
        },
      });
      assert.equal(legitDelegated.name, "delegated-ok.txt");

      // Also works via registerDelegableToken without passing inline tokenChain
      rt.files.registerDelegableToken(rootExecToZero);
      const viaRegistered = await rt.files.createFile({
        scope,
        name: "registered-parent-ok.txt",
        content: "registered",
        ownerActorId: "actor:agent:sub_b1",
        actor: {
          actorId: "actor:agent:sub_b1",
          companyId: "co-bug1",
          capbacToken: zeroToSub,
        },
      });
      assert.equal(viaRegistered.name, "registered-parent-ok.txt");

      // Widening scope in delegated child fails even with tokenChain
      const widenedChild = CapBACAttenuator.mintToken(zeroKeys.privateKey, {
        issuerActorId: "actor:agent:zero_b1",
        issuerKeyId: "key-zero-b1",
        subjectActorId: "actor:agent:sub_b1",
        audienceTenantId: "co-bug1",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/"] },
        validFrom,
        validUntil,
        delegationDepth: 1,
        parentTokenId: rootExecToZero.tokenId,
      });
      await assert.rejects(
        () =>
          rt.files.createFile({
            scope,
            name: "widened.txt",
            content: "nope",
            ownerActorId: "actor:agent:sub_b1",
            actor: {
              actorId: "actor:agent:sub_b1",
              companyId: "co-bug1",
              capbacToken: widenedChild,
              tokenChain: [rootExecToZero],
            },
          }),
        FileAccessDeniedError
      );

      await rt.close();
    });

    it("BUG-2 & BUG-6 & Finding 3: CapBAC-only roles:[] actor in executeOperation, cross-project files:create concurrency, and raw SHA-256 on files:read", async () => {
      const dir = await makeTempDir("econara-m2-bug2-");
      const rt = new ManagedCompanyRuntime("co-bug2", { filesDataDir: dir });
      ensureStandardFileRoles(rt.identity);
      rt.enableFileCapabilities();

      const execKeys = generateKeyPair();
      rt.identity.registerActor({
        actorId: "actor:human:exec_b2",
        name: "ExecB2",
        category: "human",
        assignedRoles: ["role:executive:board_member"],
        trustLevel: "autonomous",
      });
      rt.identity.bindKey("actor:human:exec_b2", {
        keyId: "key-exec-b2",
        publicKeyHex: execKeys.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });

      rt.identity.registerActor({
        actorId: "actor:agent:cap_only",
        name: "CapOnlyAgent",
        category: "agent",
        assignedRoles: [],
        trustLevel: "autonomous",
      });

      const zeroActor: Actor = {
        id: "actor:agent:cap_only",
        type: "agent",
        name: "CapOnlyAgent",
        companyId: "co-bug2",
        roles: [],
      };
      const p1Scope = { level: "project" as const, companyId: "co-bug2", workspaceId: "ws-1", projectId: "proj-1" };
      const p2Scope = { level: "project" as const, companyId: "co-bug2", workspaceId: "ws-1", projectId: "proj-2" };

      // 1. roles: [] without token -> rejected
      const noTokenOp = await rt.executeOperation("files:create", zeroActor, {
        scope: p1Scope,
        name: "no-token.txt",
        content: "nope",
      });
      assert.equal(noTokenOp.state, "rejected");

      // 2. roles: [] with forged/unauthorized token -> rejected
      const badToken = CapBACAttenuator.mintToken(generateKeyPair().privateKey, {
        issuerActorId: "actor:human:exec_b2",
        issuerKeyId: "key-exec-b2",
        subjectActorId: "actor:agent:cap_only",
        audienceTenantId: "co-bug2",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/"] },
        validFrom: new Date(Date.now() - 5000).toISOString(),
        validUntil: new Date(Date.now() + 300_000).toISOString(),
        delegationDepth: 0,
      });
      const badTokenOp = await rt.executeOperation("files:create", zeroActor, {
        scope: p1Scope,
        name: "bad-token.txt",
        content: "nope",
        capbacToken: badToken,
      });
      assert.equal(badTokenOp.state, "rejected");

      // 3. roles: [] with valid executive-signed token -> verified
      const validToken = rt.identity.issueCapBACToken(execKeys.privateKey, {
        issuerActorId: "actor:human:exec_b2",
        issuerKeyId: "key-exec-b2",
        subjectActorId: "actor:agent:cap_only",
        audienceTenantId: "co-bug2",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/"] },
        validFrom: new Date(Date.now() - 5000).toISOString(),
        validUntil: new Date(Date.now() + 300_000).toISOString(),
        delegationDepth: 1,
      });
      const okOp = await rt.executeOperation("files:create", zeroActor, {
        scope: p1Scope,
        name: "agent-created.txt",
        content: "hello-capbac",
        capbacToken: validToken,
      });
      assert.equal(okOp.state, "verified");
      const createdFile = (okOp.output as any).file;

      // 4. Reviewer Finding 3: files:read includeContent returns raw byte SHA-256
      const readOp = await rt.executeOperation("files:read", zeroActor, {
        fileId: createdFile.id,
        includeContent: true,
        capbacToken: validToken,
      });
      assert.equal(readOp.state, "verified");
      assert.equal((readOp.output as any).contentSha256, sha256("hello-capbac"));
      assert.equal((readOp.output as any).contentSha256, createdFile.providerRef.objectHash);

      // 5. BUG-6: concurrent files:create with identical filename across proj-1 and proj-2 -> both verified
      const [op1, op2] = await Promise.all([
        rt.executeOperation("files:create", zeroActor, {
          scope: p1Scope,
          name: "config.json",
          content: '{"p":1}',
          capbacToken: validToken,
        }),
        rt.executeOperation("files:create", zeroActor, {
          scope: p2Scope,
          name: "config.json",
          content: '{"p":2}',
          capbacToken: validToken,
        }),
      ]);
      assert.equal(op1.state, "verified");
      assert.equal(op2.state, "verified");

      await rt.close();
    });

    it("BUG-3 / Finding 1: survives crash recovery when writing to existing FileControlPlaneStore without prior load()", async () => {
      const dir = await makeTempDir("econara-m2-bug3-");
      const companyId = "co-bug3";
      const scope = { level: "company" as const, companyId };
      const now = new Date().toISOString();

      const s1 = new FileControlPlaneStore(companyId, { baseDir: dir, compactionInterval: 5 });
      for (let i = 1; i <= 5; i++) {
        await s1.putFolder({
          id: `f_${i}`,
          companyId,
          scope,
          parentFolderId: null,
          path: `/Folder${i}`,
          name: `Folder${i}`,
          ownerActorId: "actor:human:a",
          createdByActorType: "human",
          version: 1,
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      await s1.close();

      // Open s2 WITHOUT calling load(), write f_6 + flush() (simulating uncompacted crash)
      const s2 = new FileControlPlaneStore(companyId, { baseDir: dir });
      await s2.putFolder({
        id: "f_6",
        companyId,
        scope,
        parentFolderId: null,
        path: "/Folder6",
        name: "Folder6",
        ownerActorId: "actor:human:a",
        createdByActorType: "human",
        version: 1,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      await s2.flush();

      const s3 = new FileControlPlaneStore(companyId, { baseDir: dir });
      await s3.load();
      assert.equal(s3.folders.size, 6);
      assert.ok(s3.folders.has("f_6"), "Lazy WAL record written after snapshot compaction must survive crash recovery");
      await s2.close();
      await s3.close();
    });

    it("BUG-4: enforces segment-boundary stateFootprintScope (files/proj-1 never matches files/proj-10)", async () => {
      const dir = await makeTempDir("econara-m2-bug4-");
      const rt = new ManagedCompanyRuntime("co-bug4", { filesDataDir: dir });
      ensureStandardFileRoles(rt.identity);

      const execKeys = generateKeyPair();
      rt.identity.registerActor({
        actorId: "actor:human:exec_b4",
        name: "ExecB4",
        category: "human",
        assignedRoles: ["role:executive:board_member"],
        trustLevel: "autonomous",
      });
      rt.identity.bindKey("actor:human:exec_b4", {
        keyId: "key-exec-b4",
        publicKeyHex: execKeys.publicKey,
        purpose: "authorization",
        validFrom: new Date(Date.now() - 60_000).toISOString(),
      });
      rt.identity.registerActor({
        actorId: "actor:agent:bot_b4",
        name: "BotB4",
        category: "agent",
        assignedRoles: [],
        trustLevel: "autonomous",
      });

      const token = rt.identity.issueCapBACToken(execKeys.privateKey, {
        issuerActorId: "actor:human:exec_b4",
        issuerKeyId: "key-exec-b4",
        subjectActorId: "actor:agent:bot_b4",
        audienceTenantId: "co-bug4",
        actionPattern: "files:*",
        constraints: { stateFootprintScope: ["files/proj-1"] },
        validFrom: new Date(Date.now() - 5000).toISOString(),
        validUntil: new Date(Date.now() + 300_000).toISOString(),
        delegationDepth: 0,
      });

      const ok = await rt.files.createFile({
        scope: { level: "project", companyId: "co-bug4", workspaceId: "ws-1", projectId: "proj-1" },
        name: "p1.txt",
        content: "ok",
        ownerActorId: "actor:agent:bot_b4",
        actor: { actorId: "actor:agent:bot_b4", companyId: "co-bug4", capbacToken: token },
      });
      assert.equal(ok.scope.projectId, "proj-1");

      await assert.rejects(
        () =>
          rt.files.createFile({
            scope: { level: "project", companyId: "co-bug4", workspaceId: "ws-1", projectId: "proj-10" },
            name: "p10.txt",
            content: "leak",
            ownerActorId: "actor:agent:bot_b4",
            actor: { actorId: "actor:agent:bot_b4", companyId: "co-bug4", capbacToken: token },
          }),
        FileAccessDeniedError
      );

      await rt.close();
    });

    it("BUG-5 / Finding 2: rejects cross-scope parentFolderId across create/update/move/copy", async () => {
      const dir = await makeTempDir("econara-m2-bug5-");
      const cas = new LocalManagedCASProvider({ baseDir: dir });
      const svc = new FileService({ companyId: "co-bug5", casProvider: cas, storageDir: dir });

      const p1Scope = { level: "project" as const, companyId: "co-bug5", workspaceId: "ws-1", projectId: "proj-1" };
      const p2Scope = { level: "project" as const, companyId: "co-bug5", workspaceId: "ws-1", projectId: "proj-2" };
      const ws2Scope = { level: "workspace" as const, companyId: "co-bug5", workspaceId: "ws-2" };

      const fProj1 = await svc.createFolder({ scope: p1Scope, name: "P1Dir", ownerActorId: "actor:human:u1" });
      const fProj2 = await svc.createFolder({ scope: p2Scope, name: "P2Dir", ownerActorId: "actor:human:u1" });

      await assert.rejects(
        () => svc.createFolder({ scope: p2Scope, parentFolderId: fProj1.id, name: "BadSub", ownerActorId: "actor:human:u1" }),
        FileValidationError
      );
      assert.throws(
        () => svc.updateFolder(fProj2.id, { parentFolderId: fProj1.id }),
        FileValidationError
      );
      await assert.rejects(
        () =>
          svc.createFile({
            scope: p2Scope,
            parentFolderId: fProj1.id,
            name: "bad.txt",
            content: "x",
            ownerActorId: "actor:human:u1",
          }),
        FileValidationError
      );

      const fileInP1 = await svc.createFile({
        scope: p1Scope,
        parentFolderId: fProj1.id,
        name: "good.txt",
        content: "hello",
        ownerActorId: "actor:human:u1",
      });

      await assert.rejects(
        () => svc.moveFile(fileInP1.id, fProj2.id, "actor:human:u1"),
        FileValidationError
      );
      await assert.rejects(
        () => svc.moveFile(fileInP1.id, fProj1.id, "actor:human:u1", { targetScope: ws2Scope }),
        FileValidationError
      );
      await assert.rejects(
        () =>
          svc.copyFile(fileInP1.id, {
            targetFolderId: fProj1.id,
            targetScope: p2Scope,
            actorId: "actor:human:u1",
          }),
        FileValidationError
      );

      await svc.close();
    });

    it("BUG-7: concurrent updateFile + hardDeleteFile leaves zero orphaned CAS blobs", async () => {
      const dir = await makeTempDir("econara-m2-bug7-");
      const cas = new LocalManagedCASProvider({ baseDir: dir });
      const svc = new FileService({ companyId: "co-bug7", casProvider: cas, storageDir: dir });
      const scope = { level: "company" as const, companyId: "co-bug7" };

      const f = await svc.createFile({
        scope,
        name: "race.bin",
        content: "initial-v1",
        ownerActorId: "actor:human:u1",
      });

      // Delay putObject slightly to guarantee deleteFile + hardDeleteFile interleave mid-update
      const origPut = cas.putObject.bind(cas);
      let delayedHash = "";
      cas.putObject = async (cid, opts) => {
        const res = await origPut(cid, opts);
        delayedHash = res.objectHash;
        await new Promise((r) => setTimeout(r, 40));
        return res;
      };

      const updPromise = svc.updateFile(f.id, {
        content: "concurrent-v2-orphan-candidate",
        actorId: "actor:human:u1",
        expectedVersion: 1,
      });

      await new Promise((r) => setTimeout(r, 10));
      svc.deleteFile(f.id, "actor:human:u1");
      const hardDelPromise = svc.hardDeleteFile(f.id, "actor:human:u1");

      await assert.rejects(() => updPromise, FileConflictError);
      const delRes = await hardDelPromise;
      assert.equal(delRes.deleted, true);

      assert.ok(delayedHash.length === 64);
      assert.equal(
        (await cas.headObject("co-bug7", delayedHash)).exists,
        false,
        "Concurrent update CAS blob must not be orphaned after hardDeleteFile"
      );
      assert.equal((await cas.headObject("co-bug7", f.providerRef.objectHash!)).exists, false);
      await svc.close();
    });

    it("BUG-8 & BUG-9: blocks viewer files:copy without targetScope and isolates project-targeted shares in company shared_with_me", async () => {
      const dir = await makeTempDir("econara-m2-bug89-");
      const rt = new ManagedCompanyRuntime("co-bug89", { filesDataDir: dir });
      ensureStandardFileRoles(rt.identity);

      rt.identity.defineRole({
        roleId: "role:finance:treasury_director",
        displayName: "Treasury Director",
        description: "Financial & file collaborator",
        inheritsFrom: [],
        permittedActions: ["financial:*", "files:*"],
      });

      rt.identity.registerActor({
        actorId: "actor:human:exec_89",
        name: "Exec89",
        category: "human",
        assignedRoles: ["role:executive:board_member"],
        trustLevel: "autonomous",
      });
      rt.identity.registerActor({
        actorId: "actor:human:collab_89",
        name: "Collab89",
        category: "human",
        assignedRoles: ["role:finance:treasury_director"],
        trustLevel: "high",
      });
      rt.identity.registerActor({
        actorId: "actor:human:viewer_89",
        name: "Viewer89",
        category: "human",
        assignedRoles: ["role:logistics:viewer"],
        trustLevel: "medium",
      });

      const ws1 = rt.createWorkspace({ id: "ws-1", name: "WS1", slug: "ws-1" });
      const ws2 = rt.createWorkspace({ id: "ws-2", name: "WS2", slug: "ws-2" });
      const p1 = rt.createProject({ id: "proj-1", workspaceId: ws1.id, name: "P1", slug: "p1" });
      const p2 = rt.createProject({ id: "proj-2", workspaceId: ws2.id, name: "P2", slug: "p2" });

      rt.bindRole({
        actorId: "actor:human:collab_89",
        roleId: "role:finance:treasury_director",
        scope: { level: "workspace", companyId: "co-bug89", workspaceId: ws1.id },
        assignedBy: "actor:human:exec_89",
      });
      rt.bindRole({
        actorId: "actor:human:collab_89",
        roleId: "role:finance:treasury_director",
        scope: { level: "project", companyId: "co-bug89", workspaceId: ws1.id, projectId: p1.id },
        assignedBy: "actor:human:exec_89",
      });

      const execCtx = { actorId: "actor:human:exec_89", companyId: "co-bug89" };
      const collabCtx = { actorId: "actor:human:collab_89", companyId: "co-bug89" };
      const viewerCtx = { actorId: "actor:human:viewer_89", companyId: "co-bug89" };
      const p1Scope = { level: "project" as const, companyId: "co-bug89", workspaceId: ws1.id, projectId: p1.id };

      const f = await rt.files.createFile({
        scope: p1Scope,
        name: "shared-doc.txt",
        content: "secret",
        ownerActorId: "actor:human:exec_89",
        actor: execCtx,
      });

      // Viewer with read share can read, but CANNOT authorize files:copy even when targetScope is omitted (BUG-8)
      rt.files.shareFile({
        fileId: f.id,
        granteeActorId: "actor:human:viewer_89",
        permissions: ["read"],
        grantedByActorId: "actor:human:exec_89",
        actor: execCtx,
      });
      assert.equal(rt.files.getFile(f.id, viewerCtx).id, f.id);
      assert.throws(
        () =>
          rt.files.getAccessGuard()!.authorizeSync({
            actorCtx: viewerCtx,
            action: "files:copy",
            scope: f.scope,
            file: f,
          }),
        FileAccessDeniedError
      );

      // Project-targeted share for ws-2/proj-2 without granteeActorId/granteeRoleId (BUG-9)
      const fTarget = await rt.files.createFile({
        scope: p1Scope,
        name: "proj2-only-share.txt",
        content: "proj2",
        ownerActorId: "actor:human:exec_89",
        actor: execCtx,
      });
      rt.files.shareFile({
        fileId: fTarget.id,
        targetWorkspaceId: ws2.id,
        targetProjectId: p2.id,
        permissions: ["read"],
        grantedByActorId: "actor:human:exec_89",
        actor: execCtx,
      });

      const companySharedForCollab = rt.files.listFiles({
        scope: { level: "company", companyId: "co-bug89" },
        view: "shared_with_me",
        actor: collabCtx,
      });
      assert.equal(
        companySharedForCollab.some((item) => item.id === fTarget.id),
        false,
        "Unbound collaborator in ws-1/proj-1 must not see ws-2/proj-2 targeted share in company-level shared_with_me"
      );

      const companySharedForExec = rt.files.listFiles({
        scope: { level: "company", companyId: "co-bug89" },
        view: "shared_with_me",
        actor: execCtx,
      });
      assert.equal(
        companySharedForExec.some((item) => item.id === fTarget.id),
        true,
        "Executive still sees project-targeted share in company-level shared_with_me"
      );

      await rt.close();
    });
  });
});
