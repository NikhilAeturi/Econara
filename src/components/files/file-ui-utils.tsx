import React from "react";
import {
  Box,
  Database,
  File as FileIcon,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Image as ImageIcon,
} from "lucide-react";
import type { FileCategory, FileNode } from "@/lib/files/types";

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatFullDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatActorLabel(actorId: string, actorType?: string): string {
  if (!actorId) return "System";
  if (actorId === "actor:root:admin" || actorId === "system") return "Admin";
  const parts = actorId.split(":");
  const raw = parts[parts.length - 1] || actorId;
  const formatted = raw
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  if (actorType === "agent" && !formatted.toLowerCase().includes("agent")) {
    return `${formatted} Agent`;
  }
  return formatted;
}

export function getHumanFileTypeLabel(file: FileNode): string {
  const lower = file.name.toLowerCase();
  if (file.kind === "repo_mount") return "Git repository";
  if (lower.endsWith(".py")) return "Python source file";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "TypeScript source file";
  if (lower.endsWith(".js") || lower.endsWith(".jsx")) return "JavaScript source file";
  if (lower.endsWith(".rs")) return "Rust source file";
  if (lower.endsWith(".go")) return "Go source file";
  if (lower.endsWith(".sol")) return "Solidity contract";
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) return "Spreadsheet";
  if (lower.endsWith(".csv") || lower.endsWith(".parquet")) return "Dataset";
  if (lower.endsWith(".pdf")) return "PDF document";
  if (lower.endsWith(".md")) return "Markdown document";
  if (lower.endsWith(".json")) return "JSON file";
  if (file.mimeType.startsWith("image/")) return "Image asset";
  if (file.category === "artifact" || file.isGeneratedOutput) return "Deployment artifact";
  if (file.category === "model") return "AI model";
  if (file.category === "contract") return "Contract document";
  if (file.category === "policy") return "Policy document";
  return `${file.category.replace("_", " ")} file`;
}

export function getSourceLabel(provider: FileNode["provider"]): string {
  switch (provider) {
    case "git_repo":
      return "Git Repository";
    case "external_git":
      return "GitHub Repository";
    case "s3_compatible":
    case "gcs":
    case "azure_blob":
      return "External Storage";
    case "managed_cas_local":
    default:
      return "Econara Storage";
  }
}

export function getFileIcon(file: FileNode, size = 16) {
  const lower = file.name.toLowerCase();
  if (file.kind === "repo_mount") {
    return <GitBranch size={size} style={{ color: "var(--cyan)", flexShrink: 0 }} />;
  }
  if (file.mimeType.startsWith("image/")) {
    return <ImageIcon size={size} style={{ color: "var(--purple)", flexShrink: 0 }} />;
  }
  if (file.category === "source_code") {
    return <FileCode2 size={size} style={{ color: "var(--cyan)", flexShrink: 0 }} />;
  }
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    return <FileSpreadsheet size={size} style={{ color: "var(--green)", flexShrink: 0 }} />;
  }
  if (file.category === "dataset" || lower.endsWith(".csv")) {
    return <Database size={size} style={{ color: "var(--purple)", flexShrink: 0 }} />;
  }
  if (file.category === "artifact" || file.isGeneratedOutput) {
    return <Box size={size} style={{ color: "var(--text-secondary)", flexShrink: 0 }} />;
  }
  if (file.mimeType.includes("json") || lower.endsWith(".json")) {
    return <FileJson size={size} style={{ color: "var(--amber)", flexShrink: 0 }} />;
  }
  if (lower.endsWith(".pdf")) {
    return <FileText size={size} style={{ color: "#e57373", flexShrink: 0 }} />;
  }
  if (file.category === "document" || file.category === "contract" || file.category === "policy") {
    return <FileText size={size} style={{ color: "var(--accent)", flexShrink: 0 }} />;
  }
  return <FileIcon size={size} style={{ color: "var(--text-secondary)", flexShrink: 0 }} />;
}

export function getCategoryStyle(category: FileCategory): React.CSSProperties {
  const map: Record<FileCategory, { bg: string; color: string }> = {
    document: { bg: "var(--accent-dim)", color: "var(--accent-hover)" },
    source_code: { bg: "var(--cyan-dim)", color: "var(--cyan)" },
    dataset: { bg: "var(--green-dim)", color: "var(--green)" },
    model: { bg: "var(--purple-dim)", color: "var(--purple)" },
    artifact: { bg: "var(--amber-dim)", color: "var(--amber)" },
    contract: { bg: "var(--accent-dim)", color: "var(--accent)" },
    telemetry: { bg: "var(--cyan-dim)", color: "var(--cyan)" },
    policy: { bg: "var(--purple-dim)", color: "var(--purple)" },
    other: { bg: "rgba(255,255,255,0.06)", color: "var(--text-secondary)" },
  };
  const s = map[category] || map.other;
  return {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "4px",
    fontSize: "11px",
    fontWeight: 500,
    background: s.bg,
    color: s.color,
    textTransform: "capitalize",
  };
}

export function isPreviewableText(mimeType: string, name: string): boolean {
  if (
    mimeType.startsWith("text/") ||
    mimeType.includes("json") ||
    mimeType.includes("xml") ||
    mimeType.includes("javascript") ||
    mimeType.includes("typescript")
  ) {
    return true;
  }
  return /\.(md|txt|json|ts|tsx|js|jsx|py|rs|go|sol|yaml|yml|toml|csv|sql|sh|css|html)$/i.test(name);
}
