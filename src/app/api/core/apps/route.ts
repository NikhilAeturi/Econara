import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { fileVersionPermission, partnerManifestSchema } from "@/lib/apps/platform-manifest";
import { appReleaseAvailable, appScopeActive, availableAppActions } from "@/lib/apps/platform";
import { can, CoreError, requirePermission, resolveScope } from "@/lib/core/authority";

export const dynamic = "force-dynamic";

const privateResponse = { headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } };
const installationId = z.string().startsWith("app-install-").max(64);
const expectedRevision = z.number().int().positive().optional();
const grants = { grantedPermissions: z.array(z.literal(fileVersionPermission)).max(1), allowAgents: z.boolean() };
const body = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("publish"), manifest: partnerManifestSchema, embeddedOrigin: z.string().max(255).optional() }),
  z.strictObject({ action: z.literal("install"), releaseId: z.string().min(1).max(240), ...grants, shareEmbeddedMetadata: z.boolean().default(false) }),
  z.strictObject({ action: z.literal("configure"), installationId, expectedRevision, ...grants, shareEmbeddedMetadata: z.boolean().optional() }),
  z.strictObject({ action: z.enum(["suspend", "resume", "uninstall"]), installationId, expectedRevision }),
  z.strictObject({ action: z.literal("launch"), installationId, mode: z.enum([
    "embedded", "web", "native:windows", "native:macos", "native:linux", "native:ios", "native:android",
  ]) }),
  z.strictObject({ action: z.literal("invoke"), installationId, actionId: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
    input: z.strictObject({ fileId: z.string().min(1).max(128), version: z.number().int().positive() }),
    channel: z.enum(["host", "embedded"]).default("host"),
  }),
]);
const requestKey = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);

async function readCommand(request: Request) {
  const stream = request.body?.getReader();
  if (!stream) throw new CoreError("An app command is required.", 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const item = await stream.read();
    if (item.done) break;
    size += item.value.byteLength;
    if (size > 262_144) {
      await stream.cancel();
      throw new CoreError("An app command is limited to 256 KB.", 413);
    }
    chunks.push(item.value);
  }
  return body.parse(JSON.parse(Buffer.concat(chunks, size).toString("utf8")));
}

export async function GET(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, query.companyId);
    const scope = resolveScope(runtime, query);
    requirePermission(runtime, principal, "core:view", scope);
    await runtime.resourceOperations.whenIdle();
    const siteOrigin = new URL(request.url).origin;
    const canManage = principal.category === "human" && can(runtime, principal, "core:manage", scope);
    const active = appScopeActive(runtime, scope);
    const installations = runtime.appPlatform.listInstallations(scope).filter((item) => canManage || item.status !== "uninstalled");
    const installedReleases = new Set(installations.map(({ releaseId }) => releaseId));
    const releases = runtime.appPlatform.listReleases().filter((release) => installedReleases.has(release.id) ||
      (canManage && release.manifest.targetScopes.includes(scope.level)))
      .map(({ targets, ...release }) => ({ ...release, publisherOrigins: [...new Set(targets.map(({ origin }) => origin))],
        available: active && appReleaseAvailable({ ...release, targets }, siteOrigin),
      }));
    return NextResponse.json({ canManage, canPublish: principal.operator && scope.level === "company", releases,
      installations: installations.map((installation) => {
        const release = runtime.appPlatform.release(installation.releaseId);
        const available = active && installation.status === "active" && appReleaseAvailable(release, siteOrigin) &&
          (principal.category === "human" || (principal.category === "agent" && installation.allowAgents));
        const canLaunch = available && principal.category === "human" && release.targets.length > 0;
        return { ...installation, available, canLaunch,
          actions: available ? availableAppActions(runtime, principal, scope, release, installation) : [],
          launchModes: canLaunch ? [...new Set(release.targets.map(({ mode }) => mode))] : [],
        };
      }),
    }, privateResponse);
  } catch (error) {
    return coreFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    const query = requestScope(request);
    const { runtime } = await authenticateRequest(request, query.companyId);
    const change = await readCommand(request);
    const siteOrigin = new URL(request.url).origin;
    return await runtime.resourceOperations.transact(async () => {
      const { principal } = await authenticateRequest(request, runtime.companyId);
      const scope = resolveScope(runtime, query);
      requirePermission(runtime, principal, "core:view", scope);
      const platform = runtime.appPlatform;
      if (change.action === "launch") {
        const launch = await platform.launch(runtime, principal, scope, change.installationId, change.mode, siteOrigin);
        return NextResponse.json({ launch }, privateResponse);
      }
      if (change.action === "invoke") {
        const key = requestKey.parse(request.headers.get("idempotency-key"));
        const result = await platform.invoke(runtime, principal, scope, change.installationId, change.actionId, change.input, key, siteOrigin, change.channel);
        return NextResponse.json(result, privateResponse);
      }
      if (change.action === "publish") {
        if (!principal.operator || scope.level !== "company") throw new CoreError("Instance administration is required to publish company releases.", 403);
        const release = await platform.publish(principal.actorId, change.manifest, siteOrigin, change.embeddedOrigin);
        return NextResponse.json({ release }, { ...privateResponse, status: 201 });
      }
      if (principal.category !== "human") throw new CoreError("App management requires a person.", 403);
      requirePermission(runtime, principal, "core:manage", scope);
      if (!appScopeActive(runtime, scope) && !["suspend", "uninstall"].includes(change.action)) {
        throw new CoreError("This scope is inactive.", 409);
      }
      if (change.action === "install") {
        const { grantedPermissions, allowAgents, shareEmbeddedMetadata } = change;
        const installation = await platform.install(principal.actorId, scope, change.releaseId,
          { grantedPermissions, allowAgents, shareEmbeddedMetadata }, siteOrigin);
        return NextResponse.json({ installation }, { ...privateResponse, status: 201 });
      }
      const appGrants = change.action === "configure" ? {
        grantedPermissions: change.grantedPermissions, allowAgents: change.allowAgents,
        shareEmbeddedMetadata: change.shareEmbeddedMetadata ?? platform.installation(scope, change.installationId).shareEmbeddedMetadata,
      } : undefined;
      const installation = await platform.update(principal.actorId, scope, change.installationId,
        change.action, siteOrigin, change.expectedRevision, appGrants);
      return NextResponse.json({ installation }, privateResponse);
    });
  } catch (error) {
    return coreFailure(error);
  }
}
