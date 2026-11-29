import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { coreRoles, isCompanyAdmin, resolveScope, CoreError } from "@/lib/core/authority";
import { OPERATOR_ACTOR_ID } from "@/lib/api/operator-session";

const actorId = z.string().min(1).max(128);
const roleId = z.string().min(1).max(128);
const secretId = z.string().regex(/^[a-f0-9]{32}$/);
const mutation = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create_actor"), name: z.string().trim().min(1).max(120), kind: z.enum(["human", "agent"]) }),
  z.object({ action: z.literal("grant_role"), actorId, roleId }),
  z.object({ action: z.literal("revoke_role"), actorId, roleId }),
  z.object({ action: z.literal("issue_key"), actorId, label: z.string().trim().min(1).max(100) }),
  z.object({ action: z.literal("revoke_key"), credentialId: secretId }),
  z.object({ action: z.literal("rotate_key"), credentialId: secretId }),
  z.object({ action: z.literal("invite"), actorId, purpose: z.enum(["onboard", "recover"]).default("onboard") }),
  z.object({ action: z.literal("revoke_invite"), inviteId: secretId }),
  z.object({ action: z.literal("offboard"), actorId }),
]);

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    if (!isCompanyAdmin(runtime, principal) || principal.category !== "human") throw new CoreError("Company administration is required.", 403);
    const members = runtime.identity.listActors()
      .filter((actor) => actor.actorId !== OPERATOR_ACTOR_ID && (actor.category === "human" || actor.category === "agent"))
      .map(({ actorId, name, category, assignedRoles, offboardedAt }) => ({ actorId, name, category, roles: assignedRoles, offboardedAt }));
    const bindings = runtime.hierarchy.listRoleBindings();
    return NextResponse.json({
      members, bindings, credentials: runtime.actorCredentials.list(), invitations: runtime.actorCredentials.listInvitations(),
      roles: [...coreRoles.map(({ id, name }) => ({ id, name })), ...(principal.operator ? [{ id: "role:admin", name: "Company administrator" }] : [])],
    }, { headers });
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime } = await authenticateRequest(request, query.companyId);
    const body = mutation.parse(await request.json());
    const result = await runtime.resourceOperations.transact(async () => {
      const { principal } = await authenticateRequest(request, runtime.companyId);
      if (!isCompanyAdmin(runtime, principal) || principal.category !== "human") throw new CoreError("Company administration is required.", 403);
      if (body.action === "create_actor") {
        const member = runtime.identity.registerActor({
          actorId: `actor:${body.kind}:${randomUUID()}`, name: body.name, category: body.kind, trustLevel: "supervised", assignedRoles: [],
        }, principal.actorId);
        await runtime.ledger.whenDurable();
        return { member: { actorId: member.actorId, name: member.name, category: member.category, roles: member.assignedRoles } };
      }
      const subjectId = "actorId" in body ? body.actorId : "credentialId" in body
        ? runtime.actorCredentials.list().find((item) => item.id === body.credentialId)?.actorId
        : runtime.actorCredentials.listInvitations().find((item) => item.id === body.inviteId)?.actorId;
      const member = subjectId && runtime.identity.getActor(subjectId);
      if (!member || member.actorId === OPERATOR_ACTOR_ID) throw new CoreError("Actor not found.", 404);
      if (member.category !== "human" && member.category !== "agent") throw new CoreError("This actor type uses an external identity provider.", 400);
      if (!principal.operator && runtime.identity.isActionPermitted(member.actorId, "core:manage-members")) {
        throw new CoreError("Instance access is required to change an administrator’s credentials or roles.", 403);
      }
      if (body.action === "offboard") {
        await runtime.actorCredentials.offboard(member.actorId, principal.actorId);
        return { success: true };
      }
      if (member.offboardedAt) throw new CoreError("This identity has been offboarded.", 409);
      if (body.action === "invite") {
        if (member.category !== "human") throw new CoreError("Use an access key to onboard an agent.", 400);
        if (body.purpose === "onboard" && runtime.actorCredentials.list().some(({ actorId, id }) =>
          actorId === member.actorId && runtime.actorCredentials.active(id))) {
          throw new CoreError("Use an account recovery invitation for a person who has active access.", 409);
        }
        return runtime.actorCredentials.invite(member.actorId, principal.actorId, body.purpose);
      }
      if (body.action === "revoke_invite") {
        await runtime.actorCredentials.revokeInvitation(body.inviteId, principal.actorId);
        return { success: true };
      }
      if (body.action === "issue_key") {
        return runtime.actorCredentials.issue(member.actorId, body.label, principal.actorId);
      }
      if (body.action === "revoke_key") {
        await runtime.actorCredentials.revoke(body.credentialId, principal.actorId);
        return { success: true };
      }
      if (body.action === "rotate_key") return runtime.actorCredentials.rotate(body.credentialId, principal.actorId);

      const scope = resolveScope(runtime, query);
      const adminRole = body.roleId === "role:admin";
      if (adminRole ? !(principal.operator && member.category === "human" && scope.level === "company")
        : !coreRoles.some((role) => role.id === body.roleId)) {
        throw new CoreError("This role is unavailable for the selected actor or scope.", 400);
      }

      if (scope.level === "company") {
        if (body.action === "grant_role") runtime.identity.assignRole(member.actorId, body.roleId, principal.actorId);
        else runtime.identity.removeRole(member.actorId, body.roleId, principal.actorId);
      } else {
        const binding = runtime.hierarchy.listRoleBindings(member.actorId, scope).find((item) => item.roleId === body.roleId);
        if (body.action === "grant_role" && !binding) {
          runtime.hierarchy.bindRole({ scope, actorId: member.actorId, roleId: body.roleId, assignedBy: principal.actorId });
        } else if (body.action === "revoke_role" && binding) {
          runtime.hierarchy.revokeRole(binding.bindingId, principal.actorId);
        }
      }
      await runtime.ledger.whenDurable();
      return { success: true };
    });
    const created = ["issue_key", "create_actor", "invite", "rotate_key"].includes(body.action);
    return NextResponse.json(result, { status: created ? 201 : 200, headers });
  } catch (error) {
    return coreFailure(error);
  }
}
