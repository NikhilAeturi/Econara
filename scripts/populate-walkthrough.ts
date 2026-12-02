import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generateKeyPair, signPayload } from "../src/lib/crypto/keys";
import { keyBindingMessage } from "../src/lib/core/signing-message";
import { startEconaraTestServer } from "../tests/e2e/files/_harness";

type ActorAccount = {
  name: string;
  actorId: string;
  key: string;
  pair: ReturnType<typeof generateKeyPair>;
};

function readLocalEnvOperatorKey(): string | undefined {
  if (process.env.ECONARA_OPERATOR_KEY?.trim()) {
    return process.env.ECONARA_OPERATOR_KEY.trim();
  }
  const envPath = resolve(".env.local");
  if (!existsSync(envPath)) return undefined;
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^ECONARA_OPERATOR_KEY\s*=\s*(.+)$/);
    if (match) {
      return match[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  return undefined;
}

export async function populateWalkthrough(baseUrl: string, operatorKey: string) {
  const api = async <T = any>(
    path: string,
    {
      key = operatorKey,
      body,
      rawBody,
      status,
      idempotencyKey = randomUUID(),
    }: {
      key?: string;
      body?: object;
      rawBody?: string | Uint8Array;
      status?: number;
      idempotencyKey?: string;
    } = {}
  ): Promise<T> => {
    const headers = new Headers();
    headers.set("Authorization", `Bearer ${key}`);
    headers.set("Idempotency-Key", idempotencyKey);
    let payload: string | Uint8Array | undefined = rawBody;
    if (body !== undefined) {
      headers.set("Content-Type", "application/json");
      payload = JSON.stringify(body);
    } else if (rawBody !== undefined) {
      headers.set("Content-Type", "application/octet-stream");
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method: payload !== undefined ? "POST" : "GET",
      headers,
      body: payload as any,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json = {} as T & { error?: string };
    try {
      if (text) json = JSON.parse(text) as T & { error?: string };
    } catch {
      throw new Error(`${path} returned non-JSON (${res.status}): ${text.slice(0, 200)}`);
    }
    if (status !== undefined) {
      assert.equal(res.status, status, `${path}: expected ${status}, got ${res.status} (${json.error ?? text})`);
    } else if (!res.ok) {
      throw new Error(`${path} failed (${res.status}): ${json.error ?? text}`);
    }
    return json;
  };

  // 1. Create a realistic company container
  const { companyId } = await api<{ companyId: string }>("/api/core/hierarchy", {
    body: { action: "create_company", name: "Atlas Autonomous Logistics" },
    status: 201,
  });
  const coQ = new URLSearchParams({ companyId }).toString();

  // 2. Create Human Governors & Autonomous Agents + Bind Signing Keys
  const createActor = async (name: string, kind: "human" | "agent", authKey = operatorKey): Promise<ActorAccount> => {
    const { member } = await api<{ member: { actorId: string } }>(`/api/core/access?${coQ}`, {
      key: authKey,
      body: { action: "create_actor", name, kind },
      status: 201,
    });
    const { key } = await api<{ key: string }>(`/api/core/access?${coQ}`, {
      key: authKey,
      body: { action: "issue_key", actorId: member.actorId, label: `${name} Console Key` },
      status: 201,
    });
    const pair = generateKeyPair();
    await api(`/api/core/signing-keys?${coQ}`, {
      key,
      body: {
        publicKey: pair.publicKey,
        signature: signPayload(keyBindingMessage(companyId, member.actorId, pair.publicKey), pair.privateKey),
      },
      status: 201,
    });
    return { name, actorId: member.actorId, key, pair };
  };

  const founder = await createActor("Maya Lin (Founder)", "human");
  await api(`/api/core/access?${coQ}`, {
    body: { action: "grant_role", actorId: founder.actorId, roleId: "role:admin" },
  });

  const treasuryApprover = await createActor("Alex Rivera (Treasury)", "human", founder.key);
  const freightManager = await createActor("Elena Vance (Freight Ops)", "human", founder.key);
  const dispatchAgent = await createActor("Dispatch Optimization AI", "agent", founder.key);
  const treasuryAgent = await createActor("Treasury Rebalancer AI", "agent", founder.key);

  // 3. Partition Company into Workspaces & Projects (Budget & Authority Boundaries)
  const { workspace: treasuryWs } = await api<{ workspace: { id: string } }>(`/api/core/hierarchy?${coQ}`, {
    key: founder.key,
    body: { action: "create_workspace", name: "Treasury & Liquidity" },
    status: 201,
  });
  const { workspace: freightWs } = await api<{ workspace: { id: string } }>(`/api/core/hierarchy?${coQ}`, {
    key: founder.key,
    body: { action: "create_workspace", name: "North Atlantic Freight" },
    status: 201,
  });

  const treasuryWsQ = new URLSearchParams({ companyId, workspaceId: treasuryWs.id }).toString();
  const freightWsQ = new URLSearchParams({ companyId, workspaceId: freightWs.id }).toString();

  const { project: liquidityProj } = await api<{ project: { id: string } }>(`/api/core/hierarchy?${treasuryWsQ}`, {
    key: founder.key,
    body: { action: "create_project", name: "Q4 Operating Reserve" },
    status: 201,
  });
  const { project: rotterdamProj } = await api<{ project: { id: string } }>(`/api/core/hierarchy?${freightWsQ}`, {
    key: founder.key,
    body: { action: "create_project", name: "Rotterdam Berth Renewal" },
    status: 201,
  });

  const liquidityProjQ = new URLSearchParams({ companyId, workspaceId: treasuryWs.id, projectId: liquidityProj.id }).toString();
  const rotterdamProjQ = new URLSearchParams({ companyId, workspaceId: freightWs.id, projectId: rotterdamProj.id }).toString();

  // Grant scoped CapBAC roles across Workspaces and Projects
  for (const scopeQ of [treasuryWsQ, liquidityProjQ, freightWsQ, rotterdamProjQ]) {
    await api(`/api/core/access?${scopeQ}`, {
      key: founder.key,
      body: { action: "grant_role", actorId: treasuryApprover.actorId, roleId: "role:core:approver" },
    });
  }
  for (const scopeQ of [freightWsQ, rotterdamProjQ]) {
    await api(`/api/core/access?${scopeQ}`, {
      key: founder.key,
      body: { action: "grant_role", actorId: freightManager.actorId, roleId: "role:core:manager" },
    });
    await api(`/api/core/access?${scopeQ}`, {
      key: founder.key,
      body: { action: "grant_role", actorId: dispatchAgent.actorId, roleId: "role:core:requester" },
    });
  }
  for (const scopeQ of [treasuryWsQ, liquidityProjQ]) {
    await api(`/api/core/access?${scopeQ}`, {
      key: founder.key,
      body: { action: "grant_role", actorId: treasuryAgent.actorId, roleId: "role:core:requester" },
    });
  }

  // 4. Register Conserved Resources & Allocate Quota Down Hierarchy
  const { resource: capital } = await api<{ resource: { id: string } }>(`/api/core/resources?${coQ}`, {
    key: founder.key,
    body: { action: "register_resource", name: "Operating Capital", unit: "USD", amount: 250000 },
    status: 201,
  });
  const { resource: berthSlots } = await api<{ resource: { id: string } }>(`/api/core/resources?${coQ}`, {
    key: founder.key,
    body: { action: "register_resource", name: "Berth Capacity Slots", unit: "units", amount: 40 },
    status: 201,
  });

  await api(`/api/hierarchy/snapshot?${treasuryWsQ}`, { key: founder.key, body: { action: "allocate", resourceId: capital.id, amount: 150000 } });
  await api(`/api/hierarchy/snapshot?${liquidityProjQ}`, { key: founder.key, body: { action: "allocate", resourceId: capital.id, amount: 60000 } });
  await api(`/api/hierarchy/snapshot?${freightWsQ}`, { key: founder.key, body: { action: "allocate", resourceId: capital.id, amount: 80000 } });
  await api(`/api/hierarchy/snapshot?${rotterdamProjQ}`, { key: founder.key, body: { action: "allocate", resourceId: capital.id, amount: 45000 } });

  await api(`/api/hierarchy/snapshot?${freightWsQ}`, { key: founder.key, body: { action: "allocate", resourceId: berthSlots.id, amount: 30 } });
  await api(`/api/hierarchy/snapshot?${rotterdamProjQ}`, { key: founder.key, body: { action: "allocate", resourceId: berthSlots.id, amount: 16 } });

  // 5. Request Operations (both completed/fulfilled and pending approval in Inbox)
  const opSettled = await api<{ operation: { id: string } }>(`/api/core/operations?${rotterdamProjQ}`, {
    key: dispatchAgent.key,
    body: {
      action: "request",
      resourceId: berthSlots.id,
      amount: 6,
      reason: "Lock Terminal B priority berth slots for MV Aurora",
    },
    status: 201,
  });
  await api(`/api/core/operations?${rotterdamProjQ}`, {
    key: treasuryApprover.key,
    body: { action: "approve", operationId: opSettled.operation.id, note: "Verified vessel arrival schedule" },
  });
  await api(`/api/core/operations?${rotterdamProjQ}`, {
    key: freightManager.key,
    body: { action: "fulfill", operationId: opSettled.operation.id, note: "Berth slots confirmed by terminal telemetry" },
  });

  await api(`/api/core/operations?${rotterdamProjQ}`, {
    key: dispatchAgent.key,
    body: {
      action: "request",
      resourceId: capital.id,
      amount: 18500,
      reason: "Authorize port crane fuel surcharge & priority customs escort",
    },
    status: 201,
  });

  await api(`/api/core/operations?${liquidityProjQ}`, {
    key: treasuryAgent.key,
    body: {
      action: "request",
      resourceId: capital.id,
      amount: 12000,
      reason: "Pre-fund Euro FX clearing reserve for week 49",
    },
    status: 201,
  });

  // 6. Publish & Start an Autonomous Workflow (paused for human review)
  const { name: wfName } = await api<{ name: string }>(`/api/core/workflows?${rotterdamProjQ}`, {
    key: freightManager.key,
    body: {
      action: "publish",
      definition: {
        slug: "berth-reserve-flow",
        version: 1,
        displayName: "Automated berth reservation",
        description: "Validates berth availability and pauses above policy threshold for governor approval.",
        finish: "reserve",
        resourceId: berthSlots.id,
        maximumAmount: 8,
      },
    },
    status: 201,
  });
  await api(`/api/core/workflows?${rotterdamProjQ}`, {
    key: freightManager.key,
    body: {
      action: "start",
      workflowName: wfName,
      version: "1",
      input: {
        resourceId: berthSlots.id,
        amount: 4,
        reason: "Reserve storm-contingency dock buffer",
      },
    },
    status: 201,
  });

  // 7. Draft & Cryptographically Sign Bilateral Commitments
  const dueDate = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const { contract: activeContract } = await api<{ contract: { id: string } }>(`/api/core/commitments?${rotterdamProjQ}`, {
    key: freightManager.key,
    body: {
      action: "draft",
      title: "Rotterdam Terminal Crane SLA",
      terms: "Guaranteed gantry crane turnaround under 4 hours per docking window.",
      resourceId: capital.id,
      amount: 15000,
      dueDate,
      counterpartyId: treasuryApprover.actorId,
      escrowAmount: 15000,
      serviceLevels: [{ metric: "fulfillmentMinutes", comparator: "lte", targetValue: 240 }],
    },
    status: 201,
  });

  const signContract = async (scopeQ: string, contractId: string, signer: ActorAccount) => {
    const { commitments } = await api<{ commitments: Array<{ id: string; signed?: { message: string } }> }>(
      `/api/core/commitments?${scopeQ}`,
      { key: signer.key }
    );
    const target = commitments.find((c) => c.id === contractId);
    assert.ok(target?.signed?.message, `Missing signed message for contract ${contractId}`);
    await api(`/api/core/commitments?${scopeQ}`, {
      key: signer.key,
      body: {
        action: "sign",
        contractId,
        signature: signPayload(target.signed.message, signer.pair.privateKey),
      },
    });
  };

  await signContract(rotterdamProjQ, activeContract.id, freightManager);
  await signContract(rotterdamProjQ, activeContract.id, treasuryApprover);
  await api(`/api/core/commitments?${rotterdamProjQ}`, {
    key: freightManager.key,
    body: { action: "activate", contractId: activeContract.id },
  });

  const { contract: pendingContract } = await api<{ contract: { id: string } }>(`/api/core/commitments?${liquidityProjQ}`, {
    key: founder.key,
    body: {
      action: "draft",
      title: "Q4 European Liquidity Facility Lock",
      terms: "Reserve standby USD clearing line subject to dual executive signature.",
      resourceId: capital.id,
      amount: 25000,
      dueDate,
      counterpartyId: treasuryApprover.actorId,
      serviceLevels: [{ metric: "amount", comparator: "gte", targetValue: 25000 }],
    },
    status: 201,
  });
  await signContract(liquidityProjQ, pendingContract.id, founder);

  // 8. Upload Ground-Truth Files in Company & Project Scopes
  await api(`/api/core/files?${coQ}&name=${encodeURIComponent("treasury-governance-charter-2026.md")}`, {
    key: founder.key,
    rawBody: "# Treasury & Governance Charter\n\nAll autonomous transfers above $10,000 require M-of-N governor countersignature.\n",
    status: 201,
  });
  await api(`/api/core/files?${rotterdamProjQ}&name=${encodeURIComponent("rotterdam-berth-schedule.json")}`, {
    key: freightManager.key,
    rawBody: JSON.stringify({ port: "NLRTM", terminal: "Terminal B", allocatedSlots: 16, reservedForVessel: "MV Aurora" }, null, 2),
    status: 201,
  });

  return {
    companyId,
    founderKey: founder.key,
    approverKey: treasuryApprover.key,
    freightManagerKey: freightManager.key,
    workspaces: [treasuryWs.id, freightWs.id],
    projects: [liquidityProj.id, rotterdamProj.id],
  };
}

async function main() {
  const verifyEphemeral = process.argv.includes("--verify-ephemeral");

  if (verifyEphemeral) {
    const server = await startEconaraTestServer({ mode: "auto", startupTimeoutMs: 45_000 });
    try {
      const result = await populateWalkthrough(server.baseUrl, server.operatorKey);
      const coQ = new URLSearchParams({ companyId: result.companyId }).toString();
      const checkRes = async (path: string, key: string) => {
        const res = await fetch(`${server.baseUrl}${path}`, { headers: { Authorization: `Bearer ${key}` } });
        assert.equal(res.status, 200, `${path} returned ${res.status}`);
        return res.json();
      };
      const inbox = await checkRes(`/api/core/inbox?${coQ}&rollup=true`, result.approverKey);
      const ops = await checkRes(`/api/core/operations?${coQ}&rollup=true`, result.founderKey);
      const commitments = await checkRes(
        `/api/core/commitments?companyId=${result.companyId}&workspaceId=${result.workspaces[1]}&projectId=${result.projects[1]}`,
        result.founderKey
      );
      const files = await checkRes(`/api/core/files?${coQ}`, result.founderKey);
      assert.ok((inbox.items?.length ?? 0) >= 2, "Expected pending Inbox items");
      assert.ok((ops.operations?.length ?? 0) >= 3, "Expected live Operations records");
      assert.ok((commitments.commitments?.length ?? 0) >= 1, "Expected Commitments");
      assert.ok((files.fileList?.length ?? 0) >= 1, "Expected Company Files");
      console.log(
        `Verified ephemeral walkthrough OK: company=${result.companyId}, inbox=${inbox.items.length}, operations=${ops.operations.length}, files=${files.fileList.length}`
      );
    } catch (err) {
      console.error("Server logs (tail):\n" + server.getLogs().slice(-25).join("\n"));
      throw err;
    } finally {
      await server.stop();
    }
    return;
  }

  const baseUrl = (process.env.ECONARA_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
  const operatorKey = readLocalEnvOperatorKey();
  if (!operatorKey) {
    console.error("Set ECONARA_OPERATOR_KEY in env or .env.local before running populate-walkthrough.");
    process.exit(1);
  }
  const result = await populateWalkthrough(baseUrl, operatorKey);
  console.log("\nWalkthrough company created cleanly via real signed APIs:");
  console.log(`  Company ID:   ${result.companyId}`);
  console.log(`  Founder Key:  ${result.founderKey}  (use on /sign-in to inspect full Admin + Company + Governance views)`);
  console.log(`  Approver Key: ${result.approverKey}  (use on /sign-in to test Inbox approvals & Commitment counter-signing)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
