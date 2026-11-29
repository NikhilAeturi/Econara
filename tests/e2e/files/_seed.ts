import { runtimeService } from "../../../src/lib/runtime-service";

async function seed() {
  const runtime = await runtimeService.ready();
  const companyId = runtime.companyId;
  const pairs = [
    { workspaceId: "ws-fleet-ops", workspaceName: "Fleet Operations", projectId: "proj-contract-settlement", projectName: "Contract Settlement" },
    { workspaceId: "ws-emea-ops", workspaceName: "EMEA Operations", projectId: "proj-route-eu", projectName: "Route EU" },
  ];
  for (const { workspaceId, workspaceName, projectId, projectName } of pairs) {
    runtime.hierarchy.createWorkspace({ id: workspaceId, name: workspaceName });
    runtime.hierarchy.createProject({ id: projectId, workspaceId, name: projectName });
  }
  const identities = [
    { actorId: "actor:human:elena_v", name: "Elena Vance", category: "human", assignedRoles: ["role:admin"], pair: undefined, role: undefined },
    { actorId: "actor:human:alex_r", name: "Alex Rivera", category: "human", assignedRoles: [], pair: pairs[0], role: "role:core:manager" },
    { actorId: "actor:human:dev_marcus", name: "Marcus Chen", category: "human", assignedRoles: [], pair: pairs[0], role: "role:core:manager" },
    { actorId: "actor:human:viewer_sam", name: "Sam Patel", category: "human", assignedRoles: [], pair: pairs[1], role: "role:core:viewer" },
    { actorId: "actor:agent:e2e_file_agent", name: "Files Agent", category: "agent", assignedRoles: [], pair: pairs[0], role: "role:core:manager" },
  ] as const;
  for (const { pair, role, assignedRoles, ...actor } of identities) {
    runtime.identity.registerActor({ ...actor, assignedRoles: [...assignedRoles], trustLevel: "supervised" });
    if (!pair || !role) continue;
    for (const scope of [
      { level: "workspace", companyId, workspaceId: pair.workspaceId },
      { level: "project", companyId, workspaceId: pair.workspaceId, projectId: pair.projectId },
    ] as const) runtime.hierarchy.bindRole({ scope, roleId: role, actorId: actor.actorId, assignedBy: "actor:root:admin" });
  }
  runtime.registerDynamicResource({ id: "usd-escrow", name: "Files graph resource", type: "currency", unit: "USD", totalCapacity: 100 });
  await runtime.ledger.flush();
  runtimeService.hostRuntime.persistTenantIndex();
}

void seed().finally(() => runtimeService.hostRuntime.close()).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
