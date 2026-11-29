import type { PartnerManifest } from "./platform-manifest";

export function fileVersionRecordActionIds(manifest: PartnerManifest): Set<string> {
  return new Set(Object.values(manifest.placements ?? {}).filter(({ surface, selection, action }) =>
    surface === "record-menu" && selection?.objectType === "core.file-version" &&
    selection.bind.fileId === "id" && selection.bind.version === "version" &&
    manifest.actions[action]?.binding.operation === "files.version.describe",
  ).map(({ action }) => action));
}
