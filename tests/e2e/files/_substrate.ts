import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { generateKeyPair } from "../../../src/lib/crypto/keys";
import { ensureStandardFileRoles } from "../../../src/lib/files/permissions";
import { CapBACAttenuator } from "../../../src/lib/identity/capbac";
import { ManagedCompanyRuntime } from "../../../src/lib/runtime/action-runtime";
import { mintAttenuatedToken, type MintAttenuatedTokenOptions } from "./_harness";

/** Exercise compatibility capabilities on the real substrate without impersonating an HTTP actor. */
export async function startFileSubstrate(test: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "econara-files-substrate-"));
  const companyId = "company-compatibility";
  const runtime = new ManagedCompanyRuntime(companyId, { storageDir: join(directory, "runtime"), filesDataDir: join(directory, "files") });
  test.after(async () => {
    try { await runtime.close(); }
    finally { await rm(directory, { recursive: true, force: true }); }
  });
  ensureStandardFileRoles(runtime.identity);
  runtime.enableFileCapabilities();
  const owner = { actorId: "actor:files:owner", companyId };
  const viewer = { actorId: "actor:files:viewer", companyId };
  const agent = { actorId: "actor:files:agent", companyId };
  runtime.identity.registerActor({ actorId: owner.actorId, name: "Files owner", category: "human", assignedRoles: ["role:admin"], trustLevel: "supervised" });
  runtime.identity.registerActor({ actorId: viewer.actorId, name: "Files reader", category: "human", assignedRoles: ["role:logistics:viewer"], trustLevel: "supervised" });
  runtime.identity.registerActor({ actorId: agent.actorId, name: "Files agent", category: "agent", assignedRoles: ["role:developer"], trustLevel: "supervised" });
  const scope = { level: "project", companyId, workspaceId: "ws-operations", projectId: "proj-artifacts" } as const;
  const target = { level: "workspace", companyId, workspaceId: "ws-review" } as const;
  const keys = generateKeyPair();
  const issuerKeyId = "files-delegator";
  runtime.identity.bindKey(owner.actorId, { keyId: issuerKeyId, publicKeyHex: keys.publicKey, purpose: "signing", validFrom: new Date().toISOString() });
  const root = CapBACAttenuator.mintToken(keys.privateKey, {
    issuerActorId: owner.actorId, issuerKeyId, subjectActorId: owner.actorId, audienceTenantId: companyId,
    actionPattern: "files:*", constraints: {}, validFrom: new Date().toISOString(),
    validUntil: new Date(Date.now() + 60 * 60 * 1000).toISOString(), delegationDepth: 3,
  });
  function issue(options: MintAttenuatedTokenOptions = {}) {
    return mintAttenuatedToken(keys.privateKey, root, agent.actorId, options);
  }
  async function create(name = "workflow-result.txt", content = "File evidence") {
    return runtime.files.createFile({ scope, name, content, ownerActorId: owner.actorId, actor: owner });
  }
  return { runtime, files: runtime.files, owner, viewer, agent, scope, target, issue, create, root, keys };
}
