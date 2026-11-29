import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { keyBindingMessage, keyReplacementMessage } from "../../../src/lib/core/signing-message";
import { verifyScopedAuditEvidence } from "../../../src/lib/core/scoped-audit";
import { generateKeyPair, signPayload, verifySignature } from "../../../src/lib/crypto/keys";
import type { ExecutableContract } from "../../../src/lib/contracts/types";
import { startEconaraTestServer } from "../files/_harness";
import { launchConsoleBrowser, consoleBrowserEnabled } from "./console-browser";

test("a replacement device reissues a pending commitment and preserves historical signatures after restart", { timeout: 90_000 }, async (context) => {
  const storage = {
    dataDir: await mkdtemp(join(tmpdir(), "econara-signing-recovery-")),
    operatorKey: randomBytes(32).toString("base64url"),
  };
  let server = await startEconaraTestServer({ mode: "start", storage });
  context.after(async () => {
    try { await server.stop(); } finally { await rm(storage.dataDir, { recursive: true, force: true }); }
  });
  async function request(path: string, body?: object, key = storage.operatorKey, status = 200) {
    const response = await fetch(server.baseUrl + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, `${path}: ${result.error ?? response.status}`);
    return result;
  }

  const { companyId } = await request("/api/core/hierarchy");
  const { workspace } = await request("/api/core/hierarchy", { action: "create_workspace", name: "Facilities" }, undefined, 201);
  const workspaceQuery = `companyId=${companyId}&workspaceId=${workspace.id}`;
  const { project } = await request(`/api/core/hierarchy?${workspaceQuery}`, { action: "create_project", name: "Equipment certification" }, undefined, 201);
  const projectQuery = `${workspaceQuery}&projectId=${project.id}`;
  const { resource } = await request("/api/core/resources", { action: "register_resource", name: "Test rig time", unit: "units", amount: 30 }, undefined, 201);
  for (const scope of [workspaceQuery, projectQuery]) {
    await request(`/api/hierarchy/snapshot?${scope}`, { action: "allocate", resourceId: resource.id, amount: 15 });
  }
  const signing = `/api/core/signing-keys?companyId=${companyId}`;
  const commitments = `/api/core/commitments?${projectQuery}`;
  async function party(name: string, roleId: string) {
    const { member } = await request("/api/core/access", { action: "create_actor", name, kind: "human" }, undefined, 201);
    const actorId = member.actorId as string;
    for (const scope of [workspaceQuery, projectQuery]) {
      await request(`/api/core/access?${scope}`, { action: "grant_role", actorId, roleId });
    }
    const { key } = await request("/api/core/access", { action: "issue_key", actorId, label: "Acceptance test" }, undefined, 201);
    const pair = generateKeyPair();
    await request(signing, {
      publicKey: pair.publicKey,
      signature: signPayload(keyBindingMessage(companyId, actorId, pair.publicKey), pair.privateKey),
    }, key, 201);
    return { actorId, key: key as string, pair };
  }
  const proposer = await party("Certification lead", "role:core:requester");
  const recipient = await party("Certification reviewer", "role:core:viewer");
  const { contract: original } = await request(commitments, {
    action: "draft", title: "Certification run", terms: "Complete the agreed test rig inspection.",
    counterpartyId: recipient.actorId, resourceId: resource.id, amount: 3,
    dueDate: new Date(Date.now() + 86400_000).toISOString(),
  }, proposer.key, 201) as { contract: ExecutableContract };
  const payload = (contract: ExecutableContract, role: "proposer" | "counterparty") =>
    ({ contractId: contract.id, contractHash: contract.contractHash, role, companyId });
  const sign = (contract: ExecutableContract, role: "proposer" | "counterparty", party: { key: string; pair: { privateKey: string } }, status = 200) =>
    request(commitments, { action: "sign", contractId: contract.id, signature: signPayload(payload(contract, role), party.pair.privateKey) }, party.key, status);
  await sign(original, "proposer", proposer);

  const replacementPair = generateKeyPair();
  const retiredKeyId = `commitment-${recipient.pair.publicKey}`;
  const replacementCommand = {
    action: "replace", retiredKeyId, publicKey: replacementPair.publicKey,
    signature: signPayload(keyReplacementMessage(companyId, recipient.actorId, retiredKeyId, replacementPair.publicKey), replacementPair.privateKey),
  };
  await request(signing, replacementCommand, proposer.key, 400);

  let page;
  let browserLabel: string | undefined;
  if (consoleBrowserEnabled) {
    const { browser, options, label } = await launchConsoleBrowser();
    browserLabel = label;
    context.after(() => browser.close());
    page = await browser.newPage(options);
    await page.goto(`${server.baseUrl}/sign-in`);
    await page.getByLabel("Access key", { exact: true }).fill(recipient.key);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/overview");
    await page.goto(`${server.baseUrl}/projects/${project.id}?channel=commitments-slas`);
    await page.getByRole("button", { name: "Replace lost signing key", exact: true }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByLabel("Current access key").fill(recipient.key);
    await page.getByRole("button", { name: "Confirm key replacement" }).click();
    await page.getByText("Lost signing key revoked. This browser can sign new drafts.").waitFor();
  } else {
    await request(signing, replacementCommand, recipient.key);
    await request(signing, replacementCommand, recipient.key);
  }
  await sign(original, "counterparty", recipient, 409);
  await request(`/api/core/commitments?${workspaceQuery}`, { action: "reissue", contractId: original.id }, recipient.key, 404);
  const reissue = { action: "reissue", contractId: original.id };
  const { contract: replacement } = await request(commitments, reissue, recipient.key) as { contract: ExecutableContract };
  assert.equal((await request(commitments, reissue, recipient.key)).contract.id, replacement.id);
  assert.notEqual(replacement.contractHash, original.contractHash);
  assert.deepEqual(replacement.commitments[0].quantity, original.commitments[0].quantity);
  assert.equal(replacement.metadata?.replacesContractHash, original.contractHash);
  assert.ok(replacement.parties.every(({ signature }) => !signature));
  await sign(replacement, "proposer", proposer);
  if (page) {
    await page.reload();
    await page.locator(`[id="${replacement.id}"]`).getByRole("button", { name: "Countersign", exact: true }).click();
    await page.getByRole("button", { name: "Confirm signature", exact: true }).click();
    await page.getByText("Signature recorded.").waitFor();
    context.diagnostic(`Replacement key generation and countersigning completed using ${browserLabel}.`);
  } else {
    await sign(replacement, "counterparty", { key: recipient.key, pair: replacementPair });
  }

  await server.stop("SIGKILL");
  server = await startEconaraTestServer({ mode: "start", storage });
  const { contract: preserved, evidence } = await request(`${commitments}&evidence=${original.id}`, undefined, proposer.key) as {
    contract: ExecutableContract; evidence: Array<{ type: string }>;
  };
  const signedProposer = preserved.parties.find(({ role }) => role === "proposer")!;
  assert.equal(preserved.state, "terminated");
  assert.equal(preserved.replacementContractId, replacement.id);
  assert.equal(preserved.contractHash, original.contractHash);
  assert.ok(verifySignature(payload(original, "proposer"), signedProposer.signature!, proposer.pair.publicKey));
  assert.ok(evidence.some(({ type }) => type === "CONTRACT_REISSUED"));
  const { contract: recovered } = await request(`${commitments}&evidence=${replacement.id}`, undefined, recipient.key) as { contract: ExecutableContract };
  const counterSignature = recovered.parties.find(({ role }) => role === "counterparty")!;
  assert.equal(recovered.state, "countersigned");
  assert.ok(verifySignature(payload(replacement, "counterparty"), counterSignature.signature!, counterSignature.publicKeyHex));
  const { signingPublicKeys } = await request(commitments, undefined, recipient.key);
  assert.deepEqual(signingPublicKeys, [counterSignature.publicKeyHex]);
  const signingAudit = await request(`/api/audit?companyId=${companyId}&category=signing&actorId=${recipient.actorId}&format=evidence`);
  assert.ok(verifyScopedAuditEvidence(signingAudit, signingAudit.signerPublicKey));
  assert.ok(signingAudit.entries.some(({ type }) => type === "CORE_SIGNING_KEY_REPLACED"));
  const contractAudit = await request(`/api/audit?${projectQuery}&category=commitment&traceId=${original.id}&format=evidence`);
  assert.ok(verifyScopedAuditEvidence(contractAudit, signingAudit.signerPublicKey));
  assert.ok(contractAudit.entries.some(({ type, actorId }) => type === "CONTRACT_REISSUED" && actorId === recipient.actorId));
});
