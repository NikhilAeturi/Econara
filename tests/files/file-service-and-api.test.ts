import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { FileService } from "../../src/lib/files/file-service";
import { LocalManagedCASProvider } from "../../src/lib/files/providers/local-cas-provider";
import { IsomorphicGitRepoProvider } from "../../src/lib/files/providers/git-repo-provider";
import { EnterpriseGraphLinker } from "../../src/lib/files/graph-linker";
import {
  FileConflictError,
  FileNotFoundError,
  FileTenantIsolationError,
} from "../../src/lib/files/errors";

describe("Unified FileService", () => {
  let tmpDir: string;
  let cas: LocalManagedCASProvider;
  let git: IsomorphicGitRepoProvider;
  let linker: EnterpriseGraphLinker;
  let service: FileService;

  const companyId = "company-test";

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "econara-fileservice-"));
    cas = new LocalManagedCASProvider({ baseDir: tmpDir });
    git = new IsomorphicGitRepoProvider({ baseDir: tmpDir });
    linker = new EnterpriseGraphLinker(companyId);
    service = new FileService({
      companyId,
      casProvider: cas,
      gitProvider: git,
      graphLinker: linker,
    });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("creates folders, uploads CAS files, computes paths, and reads content", async () => {
    const scope = { level: "company" as const, companyId };
    const eng = await service.createFolder({
      companyId,
      scope,
      name: "Engineering",
      ownerActorId: "actor:human:nikhil",
    });
    const specs = await service.createFolder({
      companyId,
      scope,
      parentFolderId: eng.id,
      name: "Specs",
      ownerActorId: "actor:human:nikhil",
    });

    assert.equal(specs.path, "/Engineering/Specs");

    const file = await service.createFile({
      companyId,
      scope,
      parentFolderId: specs.id,
      name: "architecture.md",
      category: "document",
      content: "# Unified Files\n\nContent-addressed storage.",
      ownerActorId: "actor:human:nikhil",
    });

    assert.equal(file.path, "/Engineering/Specs/architecture.md");
    assert.equal(file.version, 1);
    assert.ok(file.providerRef.objectHash);

    const buf = await service.getFileContent(file.id);
    assert.equal(buf.toString("utf8"), "# Unified Files\n\nContent-addressed storage.");
  });

  it("supports scoped views across company, workspace, and project levels", async () => {
    const compFile = await service.createFile({
      scope: { level: "company", companyId },
      name: "company-policy.json",
      category: "policy",
      content: '{"strict":true}',
      ownerActorId: "actor:human:admin",
    });
    const wsFile = await service.createFile({
      scope: { level: "workspace", companyId, workspaceId: "ws-1" },
      name: "ws-plan.md",
      content: "Workspace plan",
      ownerActorId: "actor:human:admin",
    });
    const projFile = await service.createFile({
      scope: { level: "project", companyId, workspaceId: "ws-1", projectId: "proj-1" },
      name: "dispatch.ts",
      content: "export const ok = true;",
      ownerActorId: "actor:agent:builder",
      isGeneratedOutput: true,
    });

    const companyAll = service.listFiles({ scope: { level: "company", companyId } });
    assert.equal(companyAll.length, 3);

    const wsScoped = service.listFiles({
      scope: { level: "workspace", companyId, workspaceId: "ws-1" },
    });
    assert.deepEqual(
      wsScoped.map((f) => f.id).sort(),
      [projFile.id, wsFile.id].sort()
    );

    const projScoped = service.listFiles({
      scope: { level: "project", companyId, workspaceId: "ws-1", projectId: "proj-1" },
    });
    assert.deepEqual(
      projScoped.map((f) => f.id),
      [projFile.id]
    );

    const generated = service.listFiles({
      scope: { level: "company", companyId },
      view: "generated_outputs",
    });
    assert.deepEqual(
      generated.map((f) => f.id),
      [projFile.id]
    );

    assert.ok(compFile.id);
  });

  it("handles rename, move, copy, version history, soft-delete, restore, and sharing", async () => {
    const scope = { level: "company" as const, companyId };
    const folder = await service.createFolder({
      scope,
      name: "Contracts",
      ownerActorId: "actor:human:legal",
    });

    const f = await service.createFile({
      scope,
      name: "draft.txt",
      content: "v1 text",
      ownerActorId: "actor:human:legal",
    });

    const renamed = await service.updateFile(f.id, {
      name: "sla_2026.txt",
      content: "v2 text updated",
      actorId: "actor:human:legal",
      message: "Finalized SLA",
    });
    assert.equal(renamed.version, 2);
    assert.equal(renamed.name, "sla_2026.txt");

    const moved = await service.moveFile(f.id, folder.id, "actor:human:legal");
    assert.equal(moved.path, "/Contracts/sla_2026.txt");
    assert.equal(moved.version, 3);

    const history = service.getVersionHistory(f.id);
    assert.equal(history.length, 3);
    assert.equal(history[0].version, 3);

    const copy = await service.copyFile(f.id, null, "actor:human:legal", "sla_copy.txt");
    assert.equal(copy.name, "sla_copy.txt");
    assert.notEqual(copy.id, f.id);

    service.shareFile({
      fileId: f.id,
      granteeActorId: "actor:human:alex",
      permissions: ["read"],
      grantedByActorId: "actor:human:legal",
    });

    const shared = service.listFiles({
      scope,
      view: "shared_with_me",
      actorId: "actor:human:alex",
    });
    assert.equal(shared.length, 1);
    assert.equal(shared[0].id, f.id);

    service.deleteFile(f.id, "actor:human:legal");
    assert.equal(service.listFiles({ scope, view: "trash" }).length, 1);
    assert.equal(service.listFiles({ scope, view: "all" }).length, 1); // only copy remains

    service.restoreFile(f.id, "actor:human:legal");
    assert.equal(service.listFiles({ scope, view: "trash" }).length, 0);
    assert.equal(service.listFiles({ scope, view: "all" }).length, 2);
  });

  it("supports Git-backed files and EnterpriseGraphLinker edges", async () => {
    const scope = { level: "project" as const, companyId, workspaceId: "ws-1", projectId: "proj-git" };
    const codeFile = await service.createFile({
      scope,
      name: "pricing.ts",
      provider: "git_repo",
      repoId: "repo-pricing",
      branch: "main",
      content: "export const rate = 1.2;",
      ownerActorId: "actor:human:dev",
    });

    assert.equal(codeFile.provider, "git_repo");
    assert.ok(codeFile.providerRef.commitOid);

    const content = await service.getFileContent(codeFile.id);
    assert.equal(content.toString("utf8"), "export const rate = 1.2;");

    const link = service.attachGraphLink(
      {
        fileId: codeFile.id,
        targetType: "byoc_module",
        targetId: "mod_pricing_1",
        relation: "IMPLEMENTED_BY_BYOC",
        createdByActorId: "actor:human:dev",
      },
      { verifyTarget: false }
    );
    assert.equal(link.fileId, codeFile.id);
    assert.equal(service.getGraphLinks(codeFile.id).length, 1);
  });

  it("enforces tenant isolation and OCC version checks", async () => {
    await assert.rejects(
      () =>
        service.createFile({
          companyId: "other-company",
          scope: { level: "company", companyId: "other-company" },
          name: "bad.txt",
          content: "x",
          ownerActorId: "actor:human:x",
        }),
      FileTenantIsolationError
    );

    const f = await service.createFile({
      scope: { level: "company", companyId },
      name: "occ.txt",
      content: "v1",
      ownerActorId: "actor:human:x",
    });

    await assert.rejects(
      () =>
        service.updateFile(f.id, {
          name: "occ2.txt",
          actorId: "actor:human:x",
          expectedVersion: 99,
        }),
      FileConflictError
    );

    assert.throws(() => service.getFile("missing_id"), FileNotFoundError);
  });
});
