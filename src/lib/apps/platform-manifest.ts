import { z } from "zod";
import { CoreError } from "../core/authority";

export const fileVersionPermission = "files.version.metadata";
const slug = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const text = z.string().trim().min(1).max(600);
const actorPlatforms = ["windows", "macos", "linux", "ios", "android"] as const;
const platform = z.enum(actorPlatforms);
const clientId = z.string().regex(/^[A-Za-z0-9._~-]{1,160}$/);
const url = z.string().min(1).max(2048);

const subjectIdSchema = z.strictObject({ type: z.literal("string"), minLength: z.literal(1), maxLength: z.literal(128) });
const versionSchema = z.strictObject({ type: z.literal("integer"), minimum: z.literal(1) });
const requiredInput = z.array(z.enum(["fileId", "version"])).length(2).refine((fields) => new Set(fields).size === 2);
const requiredOutput = z.array(z.enum(["fileId", "version", "contentSha256"])).length(3).refine((fields) => new Set(fields).size === 3);

const action = z.strictObject({
  title: z.string().trim().min(1).max(100), description: text, effect: z.literal("read"), review: z.literal("policy"),
  uses: z.tuple([z.literal(fileVersionPermission)]),
  inputSchema: z.strictObject({ type: z.literal("object"), additionalProperties: z.literal(false), required: requiredInput,
    properties: z.strictObject({ fileId: subjectIdSchema, version: versionSchema }),
  }),
  outputSchema: z.strictObject({ type: z.literal("object"), additionalProperties: z.literal(false), required: requiredOutput,
    properties: z.strictObject({ fileId: subjectIdSchema, version: versionSchema,
      contentSha256: z.strictObject({ type: z.literal("string"), title: text.optional(), pattern: z.literal("^[a-f0-9]{64}$") }),
    }),
  }),
  binding: z.strictObject({ kind: z.literal("core"), operation: z.literal("files.version.describe") }),
});

export const partnerManifestSchema = z.strictObject({
  manifestVersion: z.enum(["pilot-draft-1", "pilot-draft-2"]),
  publisherId: z.string().max(120).regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/),
  appId: slug, version: z.string().max(64).regex(/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/),
  name: z.string().trim().min(1).max(80), description: text,
  targetScopes: z.array(z.enum(["company", "workspace", "project"])).min(1).max(3).refine((scopes) => new Set(scopes).size === scopes.length),
  permissions: z.strictObject({ [fileVersionPermission]: z.strictObject({ reason: text, required: z.boolean() }).optional() }),
  actions: z.record(slug, action).refine((actions) => Object.keys(actions).length <= 16),
  placements: z.record(slug, z.strictObject({
    surface: z.enum(["scope-page", "record-menu", "command"]), action: slug,
    selection: z.strictObject({ objectType: z.literal("core.file-version"), bind: z.strictObject({ fileId: z.literal("id"), version: z.literal("version") }) }).optional(),
  })).refine((placements) => Object.keys(placements).length <= 24).optional(),
  interfaces: z.strictObject({
    embedded: z.strictObject({ entry: z.string().max(240).regex(/^([A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.html$/) }).optional(),
    web: z.strictObject({ clientId, launchUrl: url }).optional(),
    native: z.partialRecord(platform, z.strictObject({ clientId, setupUrl: url, appLink: url.optional() }))
      .refine((targets) => Object.keys(targets).length > 0).optional(),
  }).refine((interfaces) => Boolean(interfaces.embedded || interfaces.web || interfaces.native)).optional(),
}).superRefine((manifest, context) => {
  const issue = (path: string[], message: string) => context.addIssue({ code: "custom", path, message });
  if (manifest.interfaces && manifest.manifestVersion !== "pilot-draft-2") issue(["interfaces"], "Worker interfaces require pilot-draft-2.");
  if (Object.keys(manifest.actions).length && !manifest.permissions[fileVersionPermission]) issue(["permissions"], "File version inspection must declare its metadata permission.");
  if (!Object.keys(manifest.actions).length && !manifest.interfaces) issue(["actions"], "Declare an action or a worker interface.");
  for (const [id, item] of Object.entries(manifest.placements ?? {})) {
    if (!Object.hasOwn(manifest.actions, item.action)) issue(["placements", id], "The placement must reference a declared action.");
    if ((item.surface === "record-menu") !== Boolean(item.selection)) issue(["placements", id], "Record menus must bind the selected file version.");
  }
});

export type PartnerManifest = z.output<typeof partnerManifestSchema>;
export type LaunchMode = "embedded" | "web" | `native:${(typeof actorPlatforms)[number]}`;
export interface AppLaunchTarget {
  mode: LaunchMode;
  url: string;
  origin: string;
  kind: "embedded" | "web" | "app_link" | "setup";
}

function staticHttpsUrl(value: string): URL | undefined {
  if (!value.startsWith("https://") || /[\\\s?#]/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && url.hostname && !url.hostname.endsWith(".")) return url;
  } catch {
    return undefined;
  }
}

function approvedOrigins(publisherId: string): Set<string> {
  const raw = process.env.ECONARA_APP_PUBLISHERS;
  if (!raw) return new Set();
  try {
    const config: unknown = JSON.parse(raw);
    if (config && typeof config === "object" && Object.hasOwn(config, publisherId)) {
      const origins: unknown = (config as Record<string, unknown>)[publisherId];
      if (Array.isArray(origins)) return new Set(origins.flatMap((value: unknown) => {
        const parsed = typeof value === "string" ? staticHttpsUrl(value) : undefined;
        return parsed?.pathname === "/" ? [parsed.origin] : [];
      }));
    }
  } catch {
    throw new CoreError("Publisher trust configuration is invalid.", 503);
  }
  return new Set();
}

/** Navigation policy checks static destinations only. An HTTPS device link leaves OS association to the browser. */
export function appLaunchTargets(manifest: PartnerManifest, siteOrigin: string, embeddedOrigin?: string) {
  if (!manifest.interfaces && !embeddedOrigin) return [];
  const allowed = approvedOrigins(manifest.publisherId);
  const ownHosts = new Set([siteOrigin, process.env.ECONARA_PUBLIC_ORIGIN].flatMap((origin) => origin ? [new URL(origin).hostname] : []));
  const interfaces = manifest.interfaces;
  const targets: AppLaunchTarget[] = [];
  function add(mode: LaunchMode, candidate: string, kind: AppLaunchTarget["kind"]) {
    const target = staticHttpsUrl(candidate);
    if (!target || !allowed.has(target.origin) || ownHosts.has(target.hostname)) {
      throw new CoreError("Every app destination must use a configured HTTPS publisher origin distinct from Econara.", 403);
    }
    targets.push({ mode, url: target.href, origin: target.origin, kind });
  }
  if (interfaces?.embedded) {
    const candidate = embeddedOrigin ?? (allowed.size === 1 ? [...allowed][0] : undefined);
    const base = candidate ? staticHttpsUrl(candidate) : undefined;
    if (!base || base.pathname !== "/") throw new CoreError("Choose an approved publisher origin for the embedded view.", 400);
    add("embedded", new URL(interfaces.embedded.entry, base).href, "embedded");
  } else if (embeddedOrigin) {
    throw new CoreError("An embedded origin requires an embedded interface.", 400);
  }
  if (interfaces?.web) add("web", interfaces.web.launchUrl, "web");
  for (const name of actorPlatforms) {
    const native = interfaces?.native?.[name];
    if (!native) continue;
    add(`native:${name}`, native.setupUrl, "setup");
    if (native.appLink) add(`native:${name}`, native.appLink, "app_link");
  }
  return targets;
}
