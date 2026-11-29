"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Building2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cloud,
  Copy,
  Database,
  Download,
  Edit3,
  File as FileIcon,
  FilePlus2,
  FileText,
  Filter,
  Folder,
  FolderInput,
  FolderPlus,
  FolderUp,
  GitBranch,
  GitFork,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MoreHorizontal,
  Network,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import ContextualSidebarLayout from "@/components/ContextualSidebarLayout";
import NavTooltip from "@/components/NavTooltip";
import type {
  DeploymentRecord,
  EnterpriseGraphLink,
  FileCategory,
  FileFolder,
  FileNode,
  FileOperationAudit,
  FilePermission,
  FileShareGrant,
  FileVersion,
  GraphRelationType,
  GraphTargetType,
  HierarchyScopeLevel,
  OrgViewFilter,
  StorageProviderKind,
  StorageSource,
} from "@/lib/files/types";
import FileDetailsPanel, { type AvailableGraphTargets } from "./FileDetailsPanel";
import {
  formatActorLabel,
  formatBytes,
  formatShortDate,
  getCategoryStyle,
  getFileIcon,
  isPreviewableText,
} from "./file-ui-utils";

interface FileStats {
  totalFiles: number;
  totalFolders: number;
  totalSizeBytes: number;
  generatedOutputsCount: number;
  sharedCount: number;
  trashCount: number;
  byCategory: Record<string, number>;
}

export interface UnifiedFilesExplorerProps {
  scopeLevel: HierarchyScopeLevel;
  companyId?: string;
  workspaceId?: string;
  projectId?: string;
  compact?: boolean;
}

type QuickAccessView = "all" | "recent" | "starred" | "shared_with_me" | "generated_outputs" | "trash";

type FileTypeFilter =
  | "all"
  | "code_repos"
  | "documents"
  | "datasets"
  | "media"
  | "models"
  | "artifacts";

type SourceFilter = "all" | "github" | "external";

const FILE_TYPE_ITEMS: Array<{ id: Exclude<FileTypeFilter, "all">; label: string; icon: React.ReactNode }> = [
  { id: "code_repos", label: "Code & Repositories", icon: <GitBranch size={15} /> },
  { id: "documents", label: "Documents", icon: <FileText size={15} /> },
  { id: "datasets", label: "Datasets", icon: <Database size={15} /> },
  { id: "media", label: "Media & Assets", icon: <ImageIcon size={15} /> },
  { id: "models", label: "Models", icon: <Sparkles size={15} /> },
  { id: "artifacts", label: "Deployment Artifacts", icon: <Box size={15} /> },
];

const CATEGORIES: Array<{ value: FileCategory | "all"; label: string }> = [
  { value: "all", label: "All Categories" },
  { value: "document", label: "Document" },
  { value: "source_code", label: "Source Code" },
  { value: "dataset", label: "Dataset" },
  { value: "model", label: "Model" },
  { value: "artifact", label: "Artifact" },
  { value: "contract", label: "Contract" },
  { value: "telemetry", label: "Telemetry" },
  { value: "policy", label: "Policy" },
  { value: "other", label: "Other" },
];

const STORAGE_QUOTA_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB

function matchesFileType(file: FileNode, typeFilter: FileTypeFilter): boolean {
  switch (typeFilter) {
    case "code_repos":
      return file.category === "source_code" || file.kind === "repo_mount" || file.provider === "git_repo";
    case "documents":
      return file.category === "document" || file.category === "contract" || file.category === "policy";
    case "datasets":
      return file.category === "dataset" || file.category === "telemetry";
    case "media":
      return (
        file.mimeType.startsWith("image/") ||
        file.mimeType.startsWith("video/") ||
        file.mimeType.startsWith("audio/")
      );
    case "models":
      return file.category === "model";
    case "artifacts":
      return file.category === "artifact" || file.isGeneratedOutput;
    case "all":
    default:
      return true;
  }
}

export default function UnifiedFilesExplorer({
  scopeLevel,
  companyId: propCompanyId,
  workspaceId: propWorkspaceId,
  projectId: propProjectId,
  compact = false,
}: UnifiedFilesExplorerProps) {
  const { activeCompanyId, workspaces, projects } = useHierarchy();
  const { activeActor, activeToken } = useCapBACAuth();
  const companyId = propCompanyId || activeCompanyId;
  const actorId = activeActor.id;

  const authHeaders = useMemo(() => {
    const headers: Record<string, string> = {
      "x-actor-id": actorId,
      "x-company-id": companyId,
    };
    if (activeToken) {
      headers["x-capbac-token"] = typeof activeToken === "string" ? activeToken : JSON.stringify(activeToken);
    }
    return headers;
  }, [actorId, activeToken, companyId]);

  // Navigation & Filters
  const [quickView, setQuickView] = useState<QuickAccessView>("all");
  const [fileTypeFilter, setFileTypeFilter] = useState<FileTypeFilter>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [viewMode, setViewMode] = useState<"table" | "grid">("table");
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [selectedWsFilter, setSelectedWsFilter] = useState<string | undefined>(propWorkspaceId);
  const [selectedProjFilter, setSelectedProjFilter] = useState<string | undefined>(propProjectId);
  const [isCompanyDirExpanded, setIsCompanyDirExpanded] = useState(true);
  const [expandedWsIds, setExpandedWsIds] = useState<Record<string, boolean>>({});
  const [categoryFilter, setCategoryFilter] = useState<FileCategory | "all">("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"name" | "updatedAt">("updatedAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  // Starred files (persisted in localStorage per company/actor)
  const starStorageKey = `econara:starred-files:${companyId}:${actorId}`;
  const [starredIds, setStarredIds] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      const raw = window.localStorage.getItem(starStorageKey);
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch {
      return new Set();
    }
  });

  const toggleStar = useCallback(
    (fileId: string) => {
      setStarredIds((prev) => {
        const next = new Set(prev);
        if (next.has(fileId)) next.delete(fileId);
        else next.add(fileId);
        if (typeof window !== "undefined") {
          try {
            window.localStorage.setItem(starStorageKey, JSON.stringify(Array.from(next)));
          } catch {
            // ignore storage errors
          }
        }
        return next;
      });
    },
    [starStorageKey]
  );

  // Data state
  const [files, setFiles] = useState<FileNode[]>([]);
  const [folders, setFolders] = useState<FileFolder[]>([]);
  const [allFolders, setAllFolders] = useState<FileFolder[]>([]);
  const [stats, setStats] = useState<FileStats | null>(null);
  const [storageSources, setStorageSources] = useState<StorageSource[]>([]);
  const [availableGraphTargets, setAvailableGraphTargets] = useState<AvailableGraphTargets | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Selection & Details Panel state
  const [openMenuFileId, setOpenMenuFileId] = useState<string | null>(null);
  const [inspectedFile, setInspectedFile] = useState<FileNode | null>(null);
  const [fileVersions, setFileVersions] = useState<FileVersion[]>([]);
  const [fileGraphLinks, setFileGraphLinks] = useState<Array<{ link: EnterpriseGraphLink; resolved: any }>>([]);
  const [deploymentBindings, setDeploymentBindings] = useState<DeploymentRecord[]>([]);
  const [fileShares, setFileShares] = useState<FileShareGrant[]>([]);
  const [fileAudits, setFileAudits] = useState<FileOperationAudit[]>([]);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string>("");
  const [isEditingContent, setIsEditingContent] = useState(false);

  // Create or Add Menu + Modals
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadMode, setUploadMode] = useState<"file" | "create">("file");
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [createFileName, setCreateFileName] = useState("");
  const [createFileContent, setCreateFileContent] = useState("");
  const [uploadCategory, setUploadCategory] = useState<FileCategory>("document");
  const [uploadProvider, setUploadProvider] = useState<StorageProviderKind>("managed_cas_local");
  const [uploadIsGenerated, setUploadIsGenerated] = useState(false);
  const [uploadTargetWsId, setUploadTargetWsId] = useState<string>(propWorkspaceId || "");
  const [uploadTargetProjId, setUploadTargetProjId] = useState<string>(propProjectId || "");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");

  // Create Repository Modal
  const [showCreateRepoModal, setShowCreateRepoModal] = useState(false);
  const [repoNameInput, setRepoNameInput] = useState("");
  const [repoBranchInput, setRepoBranchInput] = useState("main");
  const [repoReadmeInput, setRepoReadmeInput] = useState("");

  // Connect Source Modal (Repository or External Storage)
  const [showConnectSourceModal, setShowConnectSourceModal] = useState(false);
  const [connectKind, setConnectKind] = useState<"repository" | "storage">("repository");
  const [connectName, setConnectName] = useState("");
  const [connectProvider, setConnectProvider] = useState<StorageProviderKind>("external_git");
  const [connectLocation, setConnectLocation] = useState("");
  const [connectCredentialRef, setConnectCredentialRef] = useState("");

  const [renameTarget, setRenameTarget] = useState<FileNode | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const [moveTarget, setMoveTarget] = useState<FileNode | null>(null);
  const [moveFolderId, setMoveFolderId] = useState<string>("");

  const [shareTarget, setShareTarget] = useState<FileNode | null>(null);
  const [shareGrantee, setShareGrantee] = useState("");
  const [sharePerm, setSharePerm] = useState<FilePermission>("read");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);

  // Close Create or Add popover on outside click
  useEffect(() => {
    if (!showCreateMenu) return;
    function handleOutside(e: MouseEvent) {
      if (createMenuRef.current && !createMenuRef.current.contains(e.target as Node)) {
        setShowCreateMenu(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [showCreateMenu]);

  const effectiveScope = useMemo(() => {
    if (scopeLevel === "project") {
      return { level: "project" as const, workspaceId: propWorkspaceId, projectId: propProjectId };
    }
    if (scopeLevel === "workspace") {
      return { level: "workspace" as const, workspaceId: propWorkspaceId };
    }
    if (selectedProjFilter && selectedWsFilter) {
      return { level: "project" as const, workspaceId: selectedWsFilter, projectId: selectedProjFilter };
    }
    if (selectedWsFilter) {
      return { level: "workspace" as const, workspaceId: selectedWsFilter };
    }
    return { level: "company" as const };
  }, [scopeLevel, propWorkspaceId, propProjectId, selectedWsFilter, selectedProjFilter]);

  const apiOrgView: OrgViewFilter = useMemo(() => {
    if (quickView === "generated_outputs") return "generated_outputs";
    if (quickView === "shared_with_me") return "shared_with_me";
    if (quickView === "trash") return "trash";
    if (quickView === "recent" || quickView === "starred" || fileTypeFilter !== "all" || sourceFilter !== "all") {
      return "workspaces_tree";
    }
    return "all";
  }, [quickView, fileTypeFilter, sourceFilter]);

  const notify = useCallback((type: "success" | "error", message: string) => {
    setFeedback({ type, message });
    if (type === "success") {
      setTimeout(() => setFeedback(null), 4000);
    }
  }, []);

  const loadFiles = useCallback(async () => {
    if (!companyId || !actorId) return;
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("companyId", companyId);
      params.set("scope", effectiveScope.level);
      if (effectiveScope.workspaceId) params.set("workspaceId", effectiveScope.workspaceId);
      if (effectiveScope.projectId) params.set("projectId", effectiveScope.projectId);
      params.set("view", apiOrgView);
      if (currentFolderId && apiOrgView === "all") params.set("folderId", currentFolderId);
      if (categoryFilter !== "all") params.set("category", categoryFilter);
      if (search.trim()) params.set("search", search.trim());

      const res = await fetch(`/api/files?${params.toString()}`, { headers: authHeaders });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to load files");
      }

      setFiles(data.files || []);
      setFolders(data.folders || []);
      setAllFolders(data.allFolders || []);
      setStats(data.stats || null);
      setStorageSources(data.storageSources || []);
      setAvailableGraphTargets(data.availableGraphTargets || null);
    } catch (err: any) {
      notify("error", err?.message || "Failed to load files");
    } finally {
      setIsLoading(false);
    }
  }, [companyId, actorId, effectiveScope, apiOrgView, currentFolderId, categoryFilter, search, notify, authHeaders]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const loadFileDetails = useCallback(
    async (file: FileNode) => {
      setInspectedFile(file);
      setIsEditingContent(false);
      setPreviewText(null);
      try {
        const res = await fetch(
          `/api/files?companyId=${encodeURIComponent(companyId)}&fileId=${encodeURIComponent(file.id)}`,
          { headers: authHeaders }
        );
        const data = await res.json();
        if (res.ok && data.success) {
          setInspectedFile(data.file);
          setFileVersions(data.versions || []);
          setFileGraphLinks(data.graphLinks || []);
          setDeploymentBindings(data.deploymentBindings || []);
          setFileShares(data.shares || []);
          setFileAudits(data.audits || []);
        }

        if (isPreviewableText(file.mimeType, file.name) && file.sizeBytes <= 256 * 1024) {
          const contentRes = await fetch(
            `/api/files/${encodeURIComponent(file.id)}/download?companyId=${encodeURIComponent(companyId)}&inline=1`,
            { headers: authHeaders }
          );
          if (contentRes.ok) {
            const text = await contentRes.text();
            setPreviewText(text);
            setEditingText(text);
          }
        }
      } catch (err: any) {
        notify("error", err?.message || "Failed to inspect file");
      }
    },
    [companyId, notify, authHeaders]
  );

  const breadcrumbs = useMemo(() => {
    const chain: FileFolder[] = [];
    let cur = currentFolderId;
    const map = new Map(allFolders.map((f) => [f.id, f]));
    let guard = 0;
    while (cur && guard < 30) {
      const f = map.get(cur);
      if (!f) break;
      chain.unshift(f);
      cur = f.parentFolderId;
      guard += 1;
    }
    return chain;
  }, [currentFolderId, allFolders]);

  const filteredAndSortedFiles = useMemo(() => {
    let list = files.filter((f) => {
      if (quickView === "starred" && !starredIds.has(f.id)) return false;
      if (fileTypeFilter !== "all" && !matchesFileType(f, fileTypeFilter)) return false;
      if (sourceFilter === "github" && f.provider !== "git_repo" && f.provider !== "external_git") return false;
      if (
        sourceFilter === "external" &&
        f.provider !== "s3_compatible" &&
        f.provider !== "gcs" &&
        f.provider !== "azure_blob"
      ) {
        return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      if (quickView === "recent") {
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      const cmp = sortBy === "name" ? a.name.localeCompare(b.name) : a.updatedAt.localeCompare(b.updatedAt);
      return sortDir === "asc" ? cmp : -cmp;
    });

    return list;
  }, [files, quickView, starredIds, fileTypeFilter, sourceFilter, sortBy, sortDir]);

  const visibleFolders = useMemo(() => {
    if (
      quickView !== "all" ||
      fileTypeFilter !== "all" ||
      sourceFilter !== "all" ||
      search.trim()
    ) {
      return [];
    }
    return folders;
  }, [folders, quickView, fileTypeFilter, sourceFilter, search]);

  function toggleSort(col: "name" | "updatedAt") {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir(col === "name" ? "asc" : "desc");
    }
  }

  function resetToAllFiles() {
    setQuickView("all");
    setFileTypeFilter("all");
    setSourceFilter("all");
    setSelectedWsFilter(undefined);
    setSelectedProjFilter(undefined);
    setCurrentFolderId(null);
  }

  async function handleMultipartUpload(filesToUpload: File[]) {
    if (filesToUpload.length === 0) return;
    setIsSubmitting(true);
    try {
      for (const f of filesToUpload) {
        const fd = new FormData();
        fd.append("file", f);
        fd.append("companyId", companyId);
        const targetWs = propWorkspaceId || uploadTargetWsId || selectedWsFilter || "";
        const targetProj = propProjectId || uploadTargetProjId || selectedProjFilter || "";
        const lvl = targetProj ? "project" : targetWs ? "workspace" : "company";
        fd.append("scopeLevel", lvl);
        if (targetWs) fd.append("workspaceId", targetWs);
        if (targetProj) fd.append("projectId", targetProj);
        if (currentFolderId) fd.append("parentFolderId", currentFolderId);
        fd.append("provider", uploadProvider);
        fd.append("isGeneratedOutput", String(uploadIsGenerated));
        if (uploadCategory !== "other") fd.append("category", uploadCategory);

        const res = await fetch("/api/files", { method: "POST", headers: authHeaders, body: fd });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || `Failed to upload ${f.name}`);
      }
      notify("success", `Uploaded ${filesToUpload.length} file${filesToUpload.length > 1 ? "s" : ""}.`);
      setUploadFiles([]);
      setShowUploadModal(false);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Upload failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateInlineFile(e: React.FormEvent) {
    e.preventDefault();
    if (!createFileName.trim()) {
      notify("error", "File name is required.");
      return;
    }
    setIsSubmitting(true);
    try {
      const targetWs = propWorkspaceId || uploadTargetWsId || selectedWsFilter || undefined;
      const targetProj = propProjectId || uploadTargetProjId || selectedProjFilter || undefined;
      const scope =
        targetProj && targetWs
          ? { level: "project" as const, companyId, workspaceId: targetWs, projectId: targetProj }
          : targetWs
            ? { level: "workspace" as const, companyId, workspaceId: targetWs }
            : { level: "company" as const, companyId };

      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "upload",
          companyId,
          scope,
          parentFolderId: currentFolderId,
          name: createFileName.trim(),
          category: uploadCategory,
          contentText: createFileContent,
          provider: uploadProvider,
          isGeneratedOutput: uploadIsGenerated,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to create file");

      notify("success", `Created "${createFileName.trim()}".`);
      setCreateFileName("");
      setCreateFileContent("");
      setShowUploadModal(false);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Failed to create file");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateRepository(e: React.FormEvent) {
    e.preventDefault();
    if (!repoNameInput.trim()) return;
    setIsSubmitting(true);
    try {
      const cleanRepo = repoNameInput.trim().replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase();
      const scope =
        effectiveScope.level === "project" && effectiveScope.workspaceId && effectiveScope.projectId
          ? { level: "project" as const, companyId, workspaceId: effectiveScope.workspaceId, projectId: effectiveScope.projectId }
          : effectiveScope.level === "workspace" && effectiveScope.workspaceId
            ? { level: "workspace" as const, companyId, workspaceId: effectiveScope.workspaceId }
            : { level: "company" as const, companyId };

      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "upload",
          companyId,
          scope,
          parentFolderId: currentFolderId,
          name: `${cleanRepo}-README.md`,
          category: "source_code",
          provider: "git_repo",
          repoId: cleanRepo,
          branch: repoBranchInput.trim() || "main",
          repoPath: "README.md",
          commitMessage: `Initialize ${cleanRepo} repository`,
          contentText: repoReadmeInput || `# ${repoNameInput.trim()}\n\nManaged Econara repository.\n`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to create repository");

      notify("success", `Created repository "${cleanRepo}".`);
      setRepoNameInput("");
      setRepoReadmeInput("");
      setShowCreateRepoModal(false);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Failed to create repository");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleConnectSource(e: React.FormEvent) {
    e.preventDefault();
    if (!connectName.trim()) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/files/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          name: connectName.trim(),
          provider: connectProvider,
          description: connectLocation.trim() || undefined,
          credentialRef: connectCredentialRef.trim() || undefined,
          config: connectLocation.trim() ? { location: connectLocation.trim() } : {},
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to connect source");

      notify("success", `Connected "${connectName.trim()}".`);
      setConnectName("");
      setConnectLocation("");
      setConnectCredentialRef("");
      setShowConnectSourceModal(false);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Failed to connect source");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setIsSubmitting(true);
    try {
      const scope =
        effectiveScope.level === "project" && effectiveScope.workspaceId && effectiveScope.projectId
          ? { level: "project" as const, companyId, workspaceId: effectiveScope.workspaceId, projectId: effectiveScope.projectId }
          : effectiveScope.level === "workspace" && effectiveScope.workspaceId
            ? { level: "workspace" as const, companyId, workspaceId: effectiveScope.workspaceId }
            : { level: "company" as const, companyId };

      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "create_folder",
          companyId,
          scope,
          parentFolderId: currentFolderId,
          name: newFolderName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to create folder");

      notify("success", `Folder "${newFolderName.trim()}" created.`);
      setNewFolderName("");
      setShowNewFolderModal(false);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Failed to create folder");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRenameSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!renameTarget || !renameValue.trim()) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "rename",
          companyId,
          fileId: renameTarget.id,
          name: renameValue.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Rename failed");

      notify("success", `Renamed to "${renameValue.trim()}".`);
      setRenameTarget(null);
      await loadFiles();
      if (inspectedFile?.id === renameTarget.id) loadFileDetails(data.file);
    } catch (err: any) {
      notify("error", err?.message || "Rename failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleMoveSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!moveTarget) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "move",
          companyId,
          fileId: moveTarget.id,
          targetFolderId: moveFolderId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Move failed");

      notify("success", `Moved "${moveTarget.name}".`);
      setMoveTarget(null);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Move failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCopyFile(file: FileNode) {
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "copy",
          companyId,
          fileId: file.id,
          targetFolderId: currentFolderId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Copy failed");
      notify("success", `Copied "${file.name}".`);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Copy failed");
    }
  }

  async function handleDeleteFile(file: FileNode) {
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ action: "delete", companyId, fileId: file.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Delete failed");
      notify("success", `Moved "${file.name}" to Trash.`);
      if (inspectedFile?.id === file.id) setInspectedFile(null);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Delete failed");
    }
  }

  async function handleRestoreFile(file: FileNode) {
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ action: "restore", companyId, fileId: file.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Restore failed");
      notify("success", `Restored "${file.name}".`);
      await loadFiles();
    } catch (err: any) {
      notify("error", err?.message || "Restore failed");
    }
  }

  async function handleSaveInlineContent() {
    if (!inspectedFile) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "update_content",
          companyId,
          fileId: inspectedFile.id,
          contentText: editingText,
          message: `Edited ${inspectedFile.name} in Explorer`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to save content");
      notify("success", `Saved new version (v${data.file.version}).`);
      setIsEditingContent(false);
      await loadFiles();
      await loadFileDetails(data.file);
    } catch (err: any) {
      notify("error", err?.message || "Failed to save content");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleShareSubmit(grantee: string, perm: FilePermission, targetFile?: FileNode) {
    const target = targetFile || shareTarget || inspectedFile;
    if (!target || !grantee.trim()) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "share",
          companyId,
          fileId: target.id,
          granteeActorId: grantee.trim(),
          permissions: [perm],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Share failed");
      notify("success", `Shared "${target.name}" with ${grantee.trim()}.`);
      setShareGrantee("");
      setShareTarget(null);
      await loadFiles();
      if (inspectedFile?.id === target.id) await loadFileDetails(inspectedFile);
    } catch (err: any) {
      notify("error", err?.message || "Share failed");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleAttachGraphLink(input: {
    targetType: GraphTargetType;
    targetId: string;
    relation: GraphRelationType;
    verifyTarget: boolean;
  }) {
    if (!inspectedFile) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          action: "attach_graph_link",
          companyId,
          fileId: inspectedFile.id,
          targetType: input.targetType,
          targetId: input.targetId,
          relation: input.relation,
          verifyTarget: input.verifyTarget,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to link to enterprise graph");
      notify("success", `Linked to ${input.targetType}:${input.targetId}.`);
      await loadFileDetails(inspectedFile);
    } catch (err: any) {
      notify("error", err?.message || "Failed to attach graph link");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDetachGraphLink(linkId: string) {
    if (!inspectedFile) return;
    try {
      const res = await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ action: "detach_graph_link", companyId, linkId }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to detach link");
      await loadFileDetails(inspectedFile);
    } catch (err: any) {
      notify("error", err?.message || "Failed to detach link");
    }
  }

  const activeBreadcrumbLabel = useMemo(() => {
    if (sourceFilter === "github") return "GitHub Repositories";
    if (sourceFilter === "external") return "External Storage";
    if (fileTypeFilter !== "all") {
      return FILE_TYPE_ITEMS.find((t) => t.id === fileTypeFilter)?.label || "Files";
    }
    if (selectedProjFilter) {
      return projects.find((p) => p.id === selectedProjFilter)?.name || "Project Files";
    }
    if (selectedWsFilter) {
      return workspaces.find((w) => w.id === selectedWsFilter)?.name || "Workspace Files";
    }
    switch (quickView) {
      case "recent":
        return "Recent";
      case "starred":
        return "Starred";
      case "shared_with_me":
        return "Shared with Me";
      case "generated_outputs":
        return "Generated Outputs";
      case "trash":
        return "Trash";
      case "all":
      default:
        return "All Files";
    }
  }, [sourceFilter, fileTypeFilter, selectedProjFilter, selectedWsFilter, quickView, projects, workspaces]);

  const inspectedWorkspaceName = useMemo(() => {
    if (!inspectedFile?.scope.workspaceId) return undefined;
    return workspaces.find((w) => w.id === inspectedFile.scope.workspaceId)?.name || inspectedFile.scope.workspaceId;
  }, [inspectedFile, workspaces]);

  const inspectedProjectName = useMemo(() => {
    if (!inspectedFile?.scope.projectId) return undefined;
    return projects.find((p) => p.id === inspectedFile.scope.projectId)?.name || inspectedFile.scope.projectId;
  }, [inspectedFile, projects]);

  const storagePercent = stats
    ? Math.min(100, Math.max(stats.totalSizeBytes > 0 ? 2 : 0, (stats.totalSizeBytes / STORAGE_QUOTA_BYTES) * 100))
    : 0;

  const explorerContent = (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        padding: compact ? "0" : "20px 26px",
        display: "flex",
        flexDirection: "column",
        gap: "14px",
        position: "relative",
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        const dropped = Array.from(e.dataTransfer.files || []);
        if (dropped.length > 0) {
          handleMultipartUpload(dropped);
        }
      }}
    >
      {/* Hidden Folder Upload Input */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory is supported in Chromium/Safari/Firefox
        webkitdirectory=""
        style={{ display: "none" }}
        onChange={(e) => {
          const selected = Array.from(e.target.files || []);
          if (selected.length > 0) {
            handleMultipartUpload(selected);
          }
          e.target.value = "";
        }}
      />

      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div
          style={{
            position: "absolute",
            inset: "8px",
            zIndex: 40,
            borderRadius: "10px",
            border: "2px dashed var(--accent)",
            background: "rgba(37, 150, 190, 0.12)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
            pointerEvents: "none",
          }}
        >
          <Upload size={32} style={{ color: "var(--accent)" }} />
          <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--text-bright)" }}>
            Drop files to upload to Econara
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "6px",
            fontSize: "13px",
            fontWeight: 500,
            background: feedback.type === "success" ? "var(--green-dim)" : "var(--red-dim)",
            border: `1px solid ${feedback.type === "success" ? "var(--green-border)" : "var(--red-border)"}`,
            color: feedback.type === "success" ? "var(--green)" : "var(--red)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            style={{ background: "none", border: "none", color: "inherit", cursor: "pointer" }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Compact scope filter bar (used in Workspace & Project tabs) */}
      {compact && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {(
              [
                { id: "all", label: "All Files" },
                { id: "recent", label: "Recent" },
                { id: "generated_outputs", label: "Generated Outputs" },
                { id: "shared_with_me", label: "Shared with Me" },
                { id: "trash", label: "Trash" },
              ] as const
            ).map((tab) => {
              const active = quickView === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setQuickView(tab.id);
                    setCurrentFolderId(null);
                  }}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "6px",
                    fontSize: "12.5px",
                    fontWeight: active ? 600 : 450,
                    border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                    background: active ? "var(--accent-dim)" : "transparent",
                    color: active ? "var(--accent)" : "var(--text-secondary)",
                    cursor: "pointer",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              setUploadMode("file");
              setShowUploadModal(true);
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "7px 12px",
              borderRadius: "6px",
              border: "none",
              background: "var(--accent)",
              color: "#ffffff",
              fontSize: "12.5px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <Plus size={14} />
            <span>New / Upload</span>
          </button>
        </div>
      )}

      {/* Breadcrumb Header */}
      <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "15px", flexWrap: "wrap" }}>
        <Building2 size={16} style={{ color: "var(--text-dim)" }} />
        <button
          type="button"
          onClick={() => resetToAllFiles()}
          style={{
            background: "none",
            border: "none",
            color: "var(--text-secondary)",
            fontWeight: 500,
            cursor: "pointer",
            padding: "2px 4px",
            fontSize: "15px",
          }}
        >
          Company
        </button>
        <ChevronRight size={14} style={{ color: "var(--text-dim)" }} />
        <button
          type="button"
          onClick={() => setCurrentFolderId(null)}
          style={{
            background: "none",
            border: "none",
            color: currentFolderId ? "var(--text-secondary)" : "var(--text-bright)",
            fontWeight: currentFolderId ? 500 : 650,
            cursor: "pointer",
            padding: "2px 4px",
            fontSize: "15px",
          }}
        >
          {activeBreadcrumbLabel}
        </button>
        {breadcrumbs.map((folder, idx) => (
          <React.Fragment key={folder.id}>
            <ChevronRight size={14} style={{ color: "var(--text-dim)" }} />
            <button
              type="button"
              onClick={() => setCurrentFolderId(folder.id)}
              style={{
                background: "none",
                border: "none",
                color: idx === breadcrumbs.length - 1 ? "var(--text-bright)" : "var(--text-secondary)",
                fontWeight: idx === breadcrumbs.length - 1 ? 650 : 500,
                cursor: "pointer",
                padding: "2px 4px",
                fontSize: "15px",
              }}
            >
              {folder.name}
            </button>
          </React.Fragment>
        ))}
      </div>

      {/* Search & View Toolbar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "8px 12px",
            borderRadius: "8px",
            border: "1px solid var(--border-subtle)",
            background: "var(--bg-card-solid)",
            flex: 1,
            minWidth: "220px",
            maxWidth: "560px",
          }}
        >
          <Search size={15} style={{ color: "var(--text-dim)", flexShrink: 0 }} />
          <input
            type="text"
            placeholder="Search files..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "var(--text-primary)",
              fontSize: "13px",
              minWidth: 0,
            }}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", display: "flex" }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <button
            type="button"
            onClick={() => setShowFilterBar((v) => !v)}
            title="Filter by category"
            style={{
              padding: "8px",
              borderRadius: "6px",
              border: `1px solid ${showFilterBar || categoryFilter !== "all" ? "var(--accent)" : "var(--border-subtle)"}`,
              background: showFilterBar || categoryFilter !== "all" ? "var(--accent-dim)" : "transparent",
              color: showFilterBar || categoryFilter !== "all" ? "var(--accent)" : "var(--text-secondary)",
              cursor: "pointer",
              display: "flex",
            }}
          >
            <Filter size={15} />
          </button>

          <div
            style={{
              display: "inline-flex",
              borderRadius: "6px",
              border: "1px solid var(--border-subtle)",
              overflow: "hidden",
            }}
          >
            <button
              type="button"
              onClick={() => setViewMode("table")}
              title="List view"
              style={{
                padding: "8px 10px",
                border: "none",
                background: viewMode === "table" ? "var(--bg-hover)" : "transparent",
                color: viewMode === "table" ? "var(--text-bright)" : "var(--text-dim)",
                cursor: "pointer",
                display: "flex",
              }}
            >
              <List size={15} />
            </button>
            <div style={{ width: "1px", background: "var(--border-subtle)" }} />
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              title="Grid view"
              style={{
                padding: "8px 10px",
                border: "none",
                background: viewMode === "grid" ? "var(--bg-hover)" : "transparent",
                color: viewMode === "grid" ? "var(--text-bright)" : "var(--text-dim)",
                cursor: "pointer",
                display: "flex",
              }}
            >
              <LayoutGrid size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Optional Category Filter Bar */}
      {showFilterBar && (
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <span style={{ fontSize: "12px", color: "var(--text-dim)" }}>Category:</span>
          {CATEGORIES.map((c) => {
            const active = categoryFilter === c.value;
            return (
              <button
                key={c.value}
                type="button"
                onClick={() => setCategoryFilter(c.value)}
                style={{
                  padding: "4px 10px",
                  borderRadius: "999px",
                  fontSize: "12px",
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                  background: active ? "var(--accent-dim)" : "transparent",
                  color: active ? "var(--accent)" : "var(--text-secondary)",
                  cursor: "pointer",
                }}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Main Content: File List/Grid + Collapsible Right Details Panel */}
      <div style={{ display: "flex", gap: "18px", alignItems: "flex-start", flex: 1, minHeight: 0 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          {isLoading ? (
            <div style={emptyBoxStyle}>Loading company files...</div>
          ) : visibleFolders.length === 0 && filteredAndSortedFiles.length === 0 ? (
            <div style={emptyBoxStyle}>
              <HardDrive size={28} style={{ color: "var(--text-dim)", marginBottom: "8px" }} />
              <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-bright)" }}>
                {quickView === "trash"
                  ? "Trash is empty"
                  : quickView === "starred"
                    ? "No starred files yet"
                    : search
                      ? "No files match your search"
                      : "No files in this view"}
              </div>
              <div style={{ fontSize: "12.5px", color: "var(--text-secondary)", maxWidth: "420px", textAlign: "center" }}>
                Drag & drop files here, or use New / Upload to add documents, datasets, or connect repositories.
              </div>
              {quickView !== "trash" && (
                <button
                  type="button"
                  onClick={() => {
                    setUploadMode("file");
                    setShowUploadModal(true);
                  }}
                  style={{
                    marginTop: "8px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "8px 14px",
                    borderRadius: "6px",
                    border: "none",
                    background: "var(--accent)",
                    color: "#fff",
                    fontSize: "12.5px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  <Plus size={14} />
                  <span>New / Upload</span>
                </button>
              )}
            </div>
          ) : viewMode === "table" ? (
            <div
              style={{
                border: "1px solid var(--border-subtle)",
                borderRadius: "10px",
                overflow: "visible",
                background: "var(--bg-card-solid)",
              }}
            >
              <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                    <th style={{ ...thStyle, cursor: "pointer" }} onClick={() => toggleSort("name")}>
                      Name {sortBy === "name" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                    </th>
                    <th style={thStyle}>Modified by</th>
                    <th style={{ ...thStyle, cursor: "pointer" }} onClick={() => toggleSort("updatedAt")}>
                      Modified {sortBy === "updatedAt" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                    </th>
                    <th style={{ ...thStyle, textAlign: "right", width: "68px" }} />
                  </tr>
                </thead>
                <tbody>
                  {/* Folders */}
                  {visibleFolders.map((folder) => (
                    <tr
                      key={folder.id}
                      onClick={() => setCurrentFolderId(folder.id)}
                      style={{
                        borderBottom: "1px solid var(--border-subtle)",
                        cursor: "pointer",
                      }}
                    >
                      <td style={tdStyle}>
                        <div style={{ display: "flex", alignItems: "center", gap: "12px", color: "var(--text-bright)", fontWeight: 500, fontSize: "13.5px" }}>
                          <Folder size={17} style={{ color: "var(--amber)", flexShrink: 0 }} />
                          <span>{folder.name}</span>
                        </div>
                      </td>
                      <td style={{ ...tdStyle, fontSize: "13px", color: "var(--text-secondary)" }}>
                        {formatActorLabel(folder.ownerActorId, folder.createdByActorType)}
                      </td>
                      <td style={{ ...tdStyle, fontSize: "13px", color: "var(--text-dim)" }}>
                        {formatShortDate(folder.updatedAt)}
                      </td>
                      <td style={tdStyle} />
                    </tr>
                  ))}

                  {/* Files */}
                  {filteredAndSortedFiles.map((file) => {
                    const isInspected = inspectedFile?.id === file.id;
                    const isMenuOpen = openMenuFileId === file.id;
                    const isStarred = starredIds.has(file.id);
                    return (
                      <tr
                        key={file.id}
                        onClick={() => loadFileDetails(file)}
                        style={{
                          borderBottom: "1px solid var(--border-subtle)",
                          background: isInspected ? "var(--bg-active)" : "transparent",
                          cursor: "pointer",
                        }}
                      >
                        <td style={tdStyle}>
                          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                            {getFileIcon(file, 17)}
                            <span style={{ color: "var(--text-bright)", fontSize: "13.5px", fontWeight: 500 }}>
                              {file.name}
                            </span>
                            {file.isGeneratedOutput && (
                              <span style={{ fontSize: "10px", padding: "1px 6px", borderRadius: "4px", background: "var(--amber-dim)", color: "var(--amber)" }}>
                                Generated
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ ...tdStyle, fontSize: "13px", color: "var(--text-secondary)" }}>
                          {formatActorLabel(file.ownerActorId, file.createdByActorType)}
                        </td>
                        <td style={{ ...tdStyle, fontSize: "13px", color: "var(--text-dim)" }}>
                          {formatShortDate(file.updatedAt)}
                        </td>
                        <td
                          style={{ ...tdStyle, textAlign: "right", position: "relative" }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                            <button
                              type="button"
                              onClick={() => toggleStar(file.id)}
                              title={isStarred ? "Unstar" : "Star"}
                              style={{
                                background: "none",
                                border: "none",
                                color: isStarred ? "var(--amber)" : "var(--text-dim)",
                                opacity: isStarred ? 1 : 0.45,
                                cursor: "pointer",
                                padding: "4px",
                                display: "flex",
                              }}
                            >
                              <Star size={14} fill={isStarred ? "currentColor" : "none"} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setOpenMenuFileId(isMenuOpen ? null : file.id)}
                              style={{
                                background: "none",
                                border: "none",
                                color: "var(--text-secondary)",
                                cursor: "pointer",
                                padding: "4px",
                                borderRadius: "4px",
                                display: "flex",
                              }}
                              aria-label={`Actions for ${file.name}`}
                            >
                              <MoreHorizontal size={16} />
                            </button>
                          </div>

                          {isMenuOpen && (
                            <div
                              style={{
                                position: "absolute",
                                right: "16px",
                                top: "38px",
                                zIndex: 60,
                                minWidth: "170px",
                                background: "var(--bg-card-solid)",
                                border: "1px solid var(--border-color-light)",
                                borderRadius: "8px",
                                padding: "5px",
                                boxShadow: "0 10px 25px rgba(0,0,0,0.45)",
                                display: "flex",
                                flexDirection: "column",
                                gap: "2px",
                              }}
                            >
                              <button
                                type="button"
                                style={menuItemStyle}
                                onClick={() => {
                                  setOpenMenuFileId(null);
                                  loadFileDetails(file);
                                }}
                              >
                                <Network size={13} /> Details & Relationships
                              </button>
                              <a
                                href={`/api/files/${encodeURIComponent(file.id)}/download?companyId=${encodeURIComponent(companyId)}`}
                                style={{ ...menuItemStyle, textDecoration: "none" }}
                                onClick={() => setOpenMenuFileId(null)}
                              >
                                <Download size={13} /> Download
                              </a>
                              {file.deletedAt === null ? (
                                <>
                                  <button
                                    type="button"
                                    style={menuItemStyle}
                                    onClick={() => {
                                      setOpenMenuFileId(null);
                                      setRenameTarget(file);
                                      setRenameValue(file.name);
                                    }}
                                  >
                                    <Edit3 size={13} /> Rename
                                  </button>
                                  <button
                                    type="button"
                                    style={menuItemStyle}
                                    onClick={() => {
                                      setOpenMenuFileId(null);
                                      setMoveTarget(file);
                                      setMoveFolderId(file.parentFolderId || "");
                                    }}
                                  >
                                    <FolderInput size={13} /> Move
                                  </button>
                                  <button
                                    type="button"
                                    style={menuItemStyle}
                                    onClick={() => {
                                      setOpenMenuFileId(null);
                                      handleCopyFile(file);
                                    }}
                                  >
                                    <Copy size={13} /> Duplicate
                                  </button>
                                  <button
                                    type="button"
                                    style={menuItemStyle}
                                    onClick={() => {
                                      setOpenMenuFileId(null);
                                      setShareTarget(file);
                                    }}
                                  >
                                    <Share2 size={13} /> Share
                                  </button>
                                  <button
                                    type="button"
                                    style={{ ...menuItemStyle, color: "var(--red)" }}
                                    onClick={() => {
                                      setOpenMenuFileId(null);
                                      handleDeleteFile(file);
                                    }}
                                  >
                                    <Trash2 size={13} /> Move to Trash
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  style={{ ...menuItemStyle, color: "var(--green)" }}
                                  onClick={() => {
                                    setOpenMenuFileId(null);
                                    handleRestoreFile(file);
                                  }}
                                >
                                  <RotateCcw size={13} /> Restore
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            /* Grid View */
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                gap: "12px",
              }}
            >
              {visibleFolders.map((folder) => (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => setCurrentFolderId(folder.id)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    padding: "14px",
                    borderRadius: "8px",
                    border: "1px solid var(--border-subtle)",
                    background: "var(--bg-card-solid)",
                    color: "var(--text-bright)",
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <Folder size={18} style={{ color: "var(--amber)", flexShrink: 0 }} />
                  <span style={{ fontSize: "13px", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {folder.name}
                  </span>
                </button>
              ))}
              {filteredAndSortedFiles.map((file) => (
                <div
                  key={file.id}
                  onClick={() => loadFileDetails(file)}
                  style={{
                    padding: "14px",
                    borderRadius: "8px",
                    border: `1px solid ${inspectedFile?.id === file.id ? "var(--accent)" : "var(--border-subtle)"}`,
                    background: "var(--bg-card-solid)",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    {getFileIcon(file)}
                    <span style={{ fontSize: "13px", fontWeight: 500, color: "var(--text-bright)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {file.name}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "11px", color: "var(--text-dim)" }}>
                    <span style={getCategoryStyle(file.category)}>{file.category.replace("_", " ")}</span>
                    <span>{formatShortDate(file.updatedAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Right Details Panel */}
        {inspectedFile && (
          <FileDetailsPanel
            companyId={companyId}
            file={inspectedFile}
            workspaceName={inspectedWorkspaceName}
            projectName={inspectedProjectName}
            isStarred={starredIds.has(inspectedFile.id)}
            onToggleStar={toggleStar}
            onClose={() => setInspectedFile(null)}
            versions={fileVersions}
            graphLinks={fileGraphLinks}
            deploymentBindings={deploymentBindings}
            shares={fileShares}
            audits={fileAudits}
            previewText={previewText}
            editingText={editingText}
            setEditingText={setEditingText}
            isEditingContent={isEditingContent}
            setIsEditingContent={setIsEditingContent}
            isSubmitting={isSubmitting}
            onSaveInlineContent={handleSaveInlineContent}
            onDeleteFile={handleDeleteFile}
            onRestoreFile={handleRestoreFile}
            onShareSubmit={(grantee, perm) => handleShareSubmit(grantee, perm, inspectedFile)}
            onAttachGraphLink={handleAttachGraphLink}
            onDetachGraphLink={handleDetachGraphLink}
            availableGraphTargets={availableGraphTargets}
          />
        )}
      </div>

      {/* ── Upload / Create File Modal ── */}
      {showUploadModal && (
        <div style={modalOverlayStyle} onClick={() => setShowUploadModal(false)}>
          <div style={modalCardStyle} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 650, color: "var(--text-bright)" }}>
                {uploadMode === "file" ? "Upload Files" : "Create New File"}
              </h3>
              <button type="button" onClick={() => setShowUploadModal(false)} style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer" }}>
                <X size={16} />
              </button>
            </div>

            {scopeLevel === "company" && workspaces.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "12px" }}>
                <label style={labelStyle}>
                  Workspace
                  <select
                    value={uploadTargetWsId}
                    onChange={(e) => {
                      setUploadTargetWsId(e.target.value);
                      setUploadTargetProjId("");
                    }}
                    style={inputStyle}
                  >
                    <option value="">Company-wide</option>
                    {workspaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label style={labelStyle}>
                  Project
                  <select
                    value={uploadTargetProjId}
                    onChange={(e) => setUploadTargetProjId(e.target.value)}
                    disabled={!uploadTargetWsId}
                    style={inputStyle}
                  >
                    <option value="">Workspace-wide</option>
                    {projects
                      .filter((p) => p.workspaceId === uploadTargetWsId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
            )}

            {uploadMode === "file" ? (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => setUploadFiles(Array.from(e.target.files || []))}
                />
                <div
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    border: "1px dashed var(--border)",
                    borderRadius: "8px",
                    padding: "24px",
                    textAlign: "center",
                    cursor: "pointer",
                    marginBottom: "14px",
                  }}
                >
                  <Upload size={22} style={{ color: "var(--accent)", marginBottom: "6px" }} />
                  <div style={{ fontSize: "13px", color: "var(--text-bright)" }}>
                    {uploadFiles.length > 0
                      ? `${uploadFiles.length} file(s) selected: ${uploadFiles.map((f) => f.name).join(", ")}`
                      : "Click to select files from your computer"}
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                  <button type="button" onClick={() => setShowUploadModal(false)} style={smallBtnStyle}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSubmitting || uploadFiles.length === 0}
                    onClick={() => handleMultipartUpload(uploadFiles)}
                    style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
                  >
                    {isSubmitting ? "Uploading..." : "Upload Files"}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCreateInlineFile} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                  <label style={labelStyle}>
                    File Name *
                    <input
                      type="text"
                      required
                      placeholder="e.g. dispatch.py or policy.md"
                      value={createFileName}
                      onChange={(e) => setCreateFileName(e.target.value)}
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    File Type
                    <select
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value as FileCategory)}
                      style={inputStyle}
                    >
                      {CATEGORIES.filter((c) => c.value !== "all").map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label style={labelStyle}>
                  Content
                  <textarea
                    rows={7}
                    placeholder="Enter file contents..."
                    value={createFileContent}
                    onChange={(e) => setCreateFileContent(e.target.value)}
                    style={{ ...inputStyle, fontFamily: "monospace", fontSize: "12px" }}
                  />
                </label>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                  <button type="button" onClick={() => setShowUploadModal(false)} style={smallBtnStyle}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
                  >
                    {isSubmitting ? "Creating..." : "Create File"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ── Create Repository Modal ── */}
      {showCreateRepoModal && (
        <div style={modalOverlayStyle} onClick={() => setShowCreateRepoModal(false)}>
          <form style={modalCardStyle} onClick={(e) => e.stopPropagation()} onSubmit={handleCreateRepository}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 650, color: "var(--text-bright)" }}>
                Create Repository
              </h3>
              <button type="button" onClick={() => setShowCreateRepoModal(false)} style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer" }}>
                <X size={16} />
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "14px" }}>
              <label style={labelStyle}>
                Repository Name *
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. fleet-engine"
                  value={repoNameInput}
                  onChange={(e) => setRepoNameInput(e.target.value)}
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                Default Branch
                <input
                  type="text"
                  value={repoBranchInput}
                  onChange={(e) => setRepoBranchInput(e.target.value)}
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                README (Optional)
                <textarea
                  rows={4}
                  placeholder="# Repository description..."
                  value={repoReadmeInput}
                  onChange={(e) => setRepoReadmeInput(e.target.value)}
                  style={{ ...inputStyle, fontFamily: "monospace", fontSize: "12px" }}
                />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" onClick={() => setShowCreateRepoModal(false)} style={smallBtnStyle}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
              >
                {isSubmitting ? "Creating..." : "Create Repository"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Connect Repository / Storage Source Modal ── */}
      {showConnectSourceModal && (
        <div style={modalOverlayStyle} onClick={() => setShowConnectSourceModal(false)}>
          <form style={modalCardStyle} onClick={(e) => e.stopPropagation()} onSubmit={handleConnectSource}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 650, color: "var(--text-bright)" }}>
                {connectKind === "repository" ? "Connect Repository" : "Connect Storage Source"}
              </h3>
              <button type="button" onClick={() => setShowConnectSourceModal(false)} style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer" }}>
                <X size={16} />
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "14px" }}>
              <label style={labelStyle}>
                Display Name *
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder={connectKind === "repository" ? "e.g. fleet-engine (GitHub)" : "e.g. Production Telemetry Bucket"}
                  value={connectName}
                  onChange={(e) => setConnectName(e.target.value)}
                  style={inputStyle}
                />
              </label>
              {connectKind === "storage" && (
                <label style={labelStyle}>
                  Storage Provider
                  <select
                    value={connectProvider}
                    onChange={(e) => setConnectProvider(e.target.value as StorageProviderKind)}
                    style={inputStyle}
                  >
                    <option value="s3_compatible">Amazon S3 / S3-Compatible</option>
                    <option value="gcs">Google Cloud Storage</option>
                    <option value="azure_blob">Azure Blob Storage</option>
                  </select>
                </label>
              )}
              <label style={labelStyle}>
                {connectKind === "repository" ? "Repository URL" : "Bucket / Container URI"}
                <input
                  type="text"
                  placeholder={connectKind === "repository" ? "https://github.com/org/repo" : "s3://company-bucket/prefix"}
                  value={connectLocation}
                  onChange={(e) => setConnectLocation(e.target.value)}
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                Credential Reference (Optional)
                <input
                  type="text"
                  placeholder="e.g. vault:secrets/github-token or env:S3_ROLE"
                  value={connectCredentialRef}
                  onChange={(e) => setConnectCredentialRef(e.target.value)}
                  style={inputStyle}
                />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" onClick={() => setShowConnectSourceModal(false)} style={smallBtnStyle}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
              >
                {isSubmitting ? "Connecting..." : "Connect"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── New Folder Modal ── */}
      {showNewFolderModal && (
        <div style={modalOverlayStyle} onClick={() => setShowNewFolderModal(false)}>
          <form style={modalCardStyle} onClick={(e) => e.stopPropagation()} onSubmit={handleCreateFolder}>
            <h3 style={{ margin: "0 0 12px", fontSize: "15px", color: "var(--text-bright)" }}>Create Folder</h3>
            <input
              type="text"
              required
              autoFocus
              placeholder="Folder name (e.g. Company Policies, Contracts)"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              style={{ ...inputStyle, marginBottom: "14px" }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" onClick={() => setShowNewFolderModal(false)} style={smallBtnStyle}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Rename Modal ── */}
      {renameTarget && (
        <div style={modalOverlayStyle} onClick={() => setRenameTarget(null)}>
          <form style={modalCardStyle} onClick={(e) => e.stopPropagation()} onSubmit={handleRenameSubmit}>
            <h3 style={{ margin: "0 0 12px", fontSize: "15px", color: "var(--text-bright)" }}>Rename File</h3>
            <input
              type="text"
              required
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              style={{ ...inputStyle, marginBottom: "14px" }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" onClick={() => setRenameTarget(null)} style={smallBtnStyle}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Move Modal ── */}
      {moveTarget && (
        <div style={modalOverlayStyle} onClick={() => setMoveTarget(null)}>
          <form style={modalCardStyle} onClick={(e) => e.stopPropagation()} onSubmit={handleMoveSubmit}>
            <h3 style={{ margin: "0 0 12px", fontSize: "15px", color: "var(--text-bright)" }}>
              Move &ldquo;{moveTarget.name}&rdquo;
            </h3>
            <select
              value={moveFolderId}
              onChange={(e) => setMoveFolderId(e.target.value)}
              style={{ ...inputStyle, marginBottom: "14px" }}
            >
              <option value="">Company Root (/)</option>
              {allFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </select>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" onClick={() => setMoveTarget(null)} style={smallBtnStyle}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
              >
                Move Here
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Share Modal ── */}
      {shareTarget && (
        <div style={modalOverlayStyle} onClick={() => setShareTarget(null)}>
          <form
            style={modalCardStyle}
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              handleShareSubmit(shareGrantee, sharePerm, shareTarget);
            }}
          >
            <h3 style={{ margin: "0 0 12px", fontSize: "15px", color: "var(--text-bright)" }}>
              Share &ldquo;{shareTarget.name}&rdquo;
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginBottom: "14px" }}>
              <input
                type="text"
                required
                placeholder="Grantee Actor ID (e.g. actor:human:alex_r)"
                value={shareGrantee}
                onChange={(e) => setShareGrantee(e.target.value)}
                style={inputStyle}
              />
              <select
                value={sharePerm}
                onChange={(e) => setSharePerm(e.target.value as FilePermission)}
                style={inputStyle}
              >
                <option value="read">Read</option>
                <option value="write">Read & Write</option>
                <option value="share">Full Share</option>
              </select>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" onClick={() => setShareTarget(null)} style={smallBtnStyle}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                style={{ ...smallBtnStyle, background: "var(--accent)", color: "#fff", borderColor: "var(--accent)" }}
              >
                Grant Access
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );

  if (compact) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "16px", minHeight: "520px" }}>
        {explorerContent}
      </div>
    );
  }

  return (
    <ContextualSidebarLayout
      title="Files"
      sidebarWidth={248}
      headerAction={
        <div ref={createMenuRef} style={{ position: "relative" }}>
          <button
            type="button"
            onClick={() => setShowCreateMenu((v) => !v)}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              width: "100%",
              padding: "9px 14px",
              borderRadius: "8px",
              border: "none",
              background: "var(--accent)",
              color: "#ffffff",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <Plus size={15} />
            <span>New / Upload</span>
          </button>

          {showCreateMenu && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: 0,
                right: 0,
                zIndex: 80,
                background: "var(--bg-card-solid)",
                border: "1px solid var(--border-color-light)",
                borderRadius: "10px",
                padding: "8px",
                boxShadow: "0 14px 36px rgba(0,0,0,0.55)",
                display: "flex",
                flexDirection: "column",
                gap: "2px",
              }}
            >
              <div style={{ fontSize: "12px", fontWeight: 650, color: "var(--text-bright)", padding: "4px 8px 6px" }}>
                Create or add
              </div>
              <button
                type="button"
                style={menuItemStyle}
                onClick={() => {
                  setShowCreateMenu(false);
                  setShowNewFolderModal(true);
                }}
              >
                <FolderPlus size={14} style={{ color: "var(--accent)" }} /> New Folder
              </button>
              <button
                type="button"
                style={menuItemStyle}
                onClick={() => {
                  setShowCreateMenu(false);
                  setUploadProvider("managed_cas_local");
                  setUploadMode("create");
                  setShowUploadModal(true);
                }}
              >
                <FilePlus2 size={14} style={{ color: "var(--accent)" }} /> New File
              </button>
              <button
                type="button"
                style={menuItemStyle}
                onClick={() => {
                  setShowCreateMenu(false);
                  setUploadProvider("managed_cas_local");
                  setUploadMode("file");
                  setShowUploadModal(true);
                }}
              >
                <Upload size={14} style={{ color: "var(--accent)" }} /> Upload Files
              </button>
              <button
                type="button"
                style={menuItemStyle}
                onClick={() => {
                  setShowCreateMenu(false);
                  folderInputRef.current?.click();
                }}
              >
                <FolderUp size={14} style={{ color: "var(--accent)" }} /> Upload Folder
              </button>
              <div style={{ height: "1px", background: "var(--border-subtle)", margin: "4px 0" }} />
              <button
                type="button"
                style={menuItemStyle}
                onClick={() => {
                  setShowCreateMenu(false);
                  setShowCreateRepoModal(true);
                }}
              >
                <GitBranch size={14} style={{ color: "var(--cyan)" }} /> Create Repository
              </button>
              <button
                type="button"
                style={menuItemStyle}
                onClick={() => {
                  setShowCreateMenu(false);
                  setConnectKind("repository");
                  setConnectProvider("external_git");
                  setShowConnectSourceModal(true);
                }}
              >
                <GitFork size={14} style={{ color: "var(--cyan)" }} /> Connect Repository
              </button>
              <button
                type="button"
                style={menuItemStyle}
                onClick={() => {
                  setShowCreateMenu(false);
                  setConnectKind("storage");
                  setConnectProvider("s3_compatible");
                  setShowConnectSourceModal(true);
                }}
              >
                <Cloud size={14} style={{ color: "var(--cyan)" }} /> Connect Storage Source
              </button>
            </div>
          )}
        </div>
      }
      collapsedHeaderAction={
        <NavTooltip label="New / Upload" enabled={true}>
          <button
            type="button"
            onClick={() => {
              setUploadMode("file");
              setShowUploadModal(true);
            }}
            aria-label="New or Upload"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "38px",
              height: "38px",
              borderRadius: "8px",
              border: "none",
              background: "var(--accent)",
              color: "#ffffff",
              cursor: "pointer",
            }}
          >
            <Plus size={16} />
          </button>
        </NavTooltip>
      }
      sections={[
        {
          title: "QUICK ACCESS",
          items: [
            {
              id: "all",
              label: "All Files",
              icon: <HardDrive size={15} />,
              active: quickView === "all" && fileTypeFilter === "all" && sourceFilter === "all" && !selectedWsFilter,
              onClick: () => resetToAllFiles(),
            },
            {
              id: "recent",
              label: "Recent",
              icon: <Clock size={15} />,
              active: quickView === "recent" && fileTypeFilter === "all" && sourceFilter === "all",
              onClick: () => {
                setQuickView("recent");
                setFileTypeFilter("all");
                setSourceFilter("all");
                setSelectedWsFilter(undefined);
                setSelectedProjFilter(undefined);
                setCurrentFolderId(null);
              },
            },
            {
              id: "starred",
              label: "Starred",
              icon: <Star size={15} />,
              count: starredIds.size > 0 ? starredIds.size : undefined,
              active: quickView === "starred" && fileTypeFilter === "all" && sourceFilter === "all",
              onClick: () => {
                setQuickView("starred");
                setFileTypeFilter("all");
                setSourceFilter("all");
                setSelectedWsFilter(undefined);
                setSelectedProjFilter(undefined);
                setCurrentFolderId(null);
              },
            },
            {
              id: "shared_with_me",
              label: "Shared with Me",
              icon: <Users size={15} />,
              count: stats?.sharedCount,
              active: quickView === "shared_with_me",
              onClick: () => {
                setQuickView("shared_with_me");
                setFileTypeFilter("all");
                setSourceFilter("all");
                setSelectedWsFilter(undefined);
                setSelectedProjFilter(undefined);
                setCurrentFolderId(null);
              },
            },
            {
              id: "generated_outputs",
              label: "Generated Outputs",
              icon: <Sparkles size={15} />,
              count: stats?.generatedOutputsCount,
              active: quickView === "generated_outputs",
              onClick: () => {
                setQuickView("generated_outputs");
                setFileTypeFilter("all");
                setSourceFilter("all");
                setSelectedWsFilter(undefined);
                setSelectedProjFilter(undefined);
                setCurrentFolderId(null);
              },
            },
            {
              id: "trash",
              label: "Trash",
              icon: <Trash2 size={15} />,
              count: stats?.trashCount,
              active: quickView === "trash",
              onClick: () => {
                setQuickView("trash");
                setFileTypeFilter("all");
                setSourceFilter("all");
                setSelectedWsFilter(undefined);
                setSelectedProjFilter(undefined);
                setCurrentFolderId(null);
              },
            },
          ],
        },
        {
          title: "FILE TYPES",
          items: FILE_TYPE_ITEMS.map((ft) => ({
            id: `type_${ft.id}`,
            label: ft.label,
            icon: ft.icon,
            active: fileTypeFilter === ft.id,
            onClick: () => {
              setQuickView("all");
              setSourceFilter("all");
              setFileTypeFilter((prev) => (prev === ft.id ? "all" : ft.id));
              setCurrentFolderId(null);
            },
          })),
        },
      ]}
      renderExtraContent={(collapsed) => {
        if (collapsed) return null;
        const externalCount = storageSources.filter(
          (s) => s.provider === "s3_compatible" || s.provider === "gcs" || s.provider === "azure_blob"
        ).length;
        const gitCount = storageSources.filter((s) => s.provider === "external_git").length;

        return (
          <>
            {/* COMPANY DIRECTORY */}
            <div style={{ display: "flex", flexDirection: "column", gap: "3px", borderTop: "1px solid var(--border-subtle)", paddingTop: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 8px 4px" }}>
                <span style={sidebarSectionHeaderStyle}>COMPANY DIRECTORY</span>
                <button
                  type="button"
                  onClick={() => setShowNewFolderModal(true)}
                  title="New Folder"
                  style={{
                    background: "none",
                    border: "none",
                    color: "var(--text-dim)",
                    cursor: "pointer",
                    padding: "2px",
                    display: "flex",
                  }}
                >
                  <FolderPlus size={13} />
                </button>
              </div>

              {/* Root: Company Files */}
              <div style={{ display: "flex", alignItems: "center" }}>
                <button
                  type="button"
                  onClick={() => setIsCompanyDirExpanded((v) => !v)}
                  style={{ background: "none", border: "none", color: "var(--text-dim)", cursor: "pointer", padding: "4px", display: "flex" }}
                  aria-label="Toggle Company Files"
                >
                  {isCompanyDirExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>
                <button
                  type="button"
                  onClick={() => resetToAllFiles()}
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    gap: "7px",
                    padding: "6px 8px",
                    borderRadius: "5px",
                    border: "none",
                    background: !selectedWsFilter && quickView === "all" && fileTypeFilter === "all" ? "var(--accent-dim)" : "transparent",
                    color: !selectedWsFilter && quickView === "all" && fileTypeFilter === "all" ? "var(--accent)" : "var(--text-bright)",
                    fontSize: "12.5px",
                    fontWeight: 550,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <Building2 size={14} style={{ color: "var(--accent)" }} />
                  <span>Company Files</span>
                </button>
              </div>

              {isCompanyDirExpanded && (
                <div style={{ paddingLeft: "14px", display: "flex", flexDirection: "column", gap: "2px" }}>
                  {workspaces.length === 0 ? (
                    <div style={{ fontSize: "11.5px", color: "var(--text-dim)", padding: "4px 10px" }}>
                      No workspaces yet
                    </div>
                  ) : (
                    workspaces.map((ws) => {
                      const wsProjects = projects.filter((p) => p.workspaceId === ws.id);
                      const isExpanded = Boolean(expandedWsIds[ws.id]);
                      const isWsSelected = selectedWsFilter === ws.id && !selectedProjFilter;
                      return (
                        <div key={ws.id}>
                          <div style={{ display: "flex", alignItems: "center" }}>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedWsIds((prev) => ({ ...prev, [ws.id]: !prev[ws.id] }))
                              }
                              style={{
                                background: "none",
                                border: "none",
                                color: "var(--text-dim)",
                                cursor: "pointer",
                                padding: "4px",
                                display: "flex",
                              }}
                              aria-label={`Toggle ${ws.name}`}
                            >
                              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setQuickView("all");
                                setFileTypeFilter("all");
                                setSourceFilter("all");
                                setSelectedWsFilter(ws.id);
                                setSelectedProjFilter(undefined);
                                setCurrentFolderId(null);
                              }}
                              style={{
                                flex: 1,
                                display: "flex",
                                alignItems: "center",
                                gap: "7px",
                                padding: "5px 8px",
                                borderRadius: "5px",
                                border: "none",
                                background: isWsSelected ? "var(--accent-dim)" : "transparent",
                                color: isWsSelected ? "var(--accent)" : "var(--text-secondary)",
                                fontSize: "12.5px",
                                fontWeight: isWsSelected ? 600 : 450,
                                cursor: "pointer",
                                textAlign: "left",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              <Folder size={13} />
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{ws.name}</span>
                            </button>
                          </div>
                          {isExpanded && wsProjects.length > 0 && (
                            <div style={{ paddingLeft: "22px", display: "flex", flexDirection: "column", gap: "2px" }}>
                              {wsProjects.map((proj) => {
                                const isProjSelected = selectedProjFilter === proj.id;
                                return (
                                  <button
                                    key={proj.id}
                                    type="button"
                                    onClick={() => {
                                      setQuickView("all");
                                      setFileTypeFilter("all");
                                      setSourceFilter("all");
                                      setSelectedWsFilter(ws.id);
                                      setSelectedProjFilter(proj.id);
                                      setCurrentFolderId(null);
                                    }}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "6px",
                                      padding: "4px 8px",
                                      borderRadius: "4px",
                                      border: "none",
                                      background: isProjSelected ? "var(--accent-dim)" : "transparent",
                                      color: isProjSelected ? "var(--accent)" : "var(--text-dim)",
                                      fontSize: "12px",
                                      cursor: "pointer",
                                      textAlign: "left",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    <span>#</span>
                                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{proj.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* CONNECTED SOURCES */}
            <div style={{ display: "flex", flexDirection: "column", gap: "3px", borderTop: "1px solid var(--border-subtle)", paddingTop: "12px" }}>
              <div style={{ ...sidebarSectionHeaderStyle, padding: "0 8px 4px" }}>CONNECTED SOURCES</div>
              <button
                type="button"
                onClick={() => {
                  setQuickView("all");
                  setFileTypeFilter("all");
                  setSourceFilter((prev) => (prev === "github" ? "all" : "github"));
                  setCurrentFolderId(null);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "6px 8px",
                  borderRadius: "6px",
                  border: "none",
                  background: sourceFilter === "github" ? "var(--bg-hover)" : "transparent",
                  color: sourceFilter === "github" ? "var(--text-bright)" : "var(--text-secondary)",
                  fontSize: "12.5px",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <GitFork size={14} />
                  <span>GitHub Repositories</span>
                </span>
                {gitCount > 0 && <span style={countPillStyle}>{gitCount}</span>}
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuickView("all");
                  setFileTypeFilter("all");
                  setSourceFilter((prev) => (prev === "external" ? "all" : "external"));
                  setCurrentFolderId(null);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "6px 8px",
                  borderRadius: "6px",
                  border: "none",
                  background: sourceFilter === "external" ? "var(--bg-hover)" : "transparent",
                  color: sourceFilter === "external" ? "var(--text-bright)" : "var(--text-secondary)",
                  fontSize: "12.5px",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Cloud size={14} />
                  <span>External Storage</span>
                </span>
                {externalCount > 0 && <span style={countPillStyle}>{externalCount}</span>}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConnectKind("repository");
                  setConnectProvider("external_git");
                  setShowConnectSourceModal(true);
                }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "6px 8px",
                  borderRadius: "6px",
                  border: "none",
                  background: "transparent",
                  color: "var(--accent)",
                  fontSize: "12.5px",
                  fontWeight: 500,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <Plus size={14} />
                <span>Connect Source</span>
              </button>
            </div>

            {/* Company Storage Meter */}
            <div style={{ marginTop: "auto", borderTop: "1px solid var(--border-subtle)", paddingTop: "12px", paddingLeft: "8px", paddingRight: "8px", display: "flex", flexDirection: "column", gap: "6px" }}>
              <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>Company storage</div>
              <div style={{ height: "5px", borderRadius: "999px", background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${storagePercent}%`,
                    background: "var(--cyan)",
                    borderRadius: "999px",
                    transition: "width 0.3s ease",
                  }}
                />
              </div>
              <div style={{ fontSize: "11.5px", color: "var(--text-dim)" }}>
                {formatBytes(stats?.totalSizeBytes || 0)} of 10 GB used
              </div>
            </div>
          </>
        );
      }}
    >
      {explorerContent}
    </ContextualSidebarLayout>
  );
}

const sidebarSectionHeaderStyle: React.CSSProperties = {
  fontSize: "10.5px",
  fontWeight: 700,
  letterSpacing: "0.06em",
  color: "var(--text-dim)",
};

const countPillStyle: React.CSSProperties = {
  fontSize: "11px",
  fontFamily: "monospace",
  padding: "1px 6px",
  borderRadius: "4px",
  background: "rgba(255,255,255,0.06)",
  color: "var(--text-dim)",
};

const thStyle: React.CSSProperties = {
  padding: "11px 16px",
  fontSize: "12px",
  fontWeight: 500,
  color: "var(--text-dim)",
  whiteSpace: "nowrap",
};

const tdStyle: React.CSSProperties = {
  padding: "11px 16px",
  verticalAlign: "middle",
  whiteSpace: "nowrap",
};

const emptyBoxStyle: React.CSSProperties = {
  border: "1px dashed var(--border-subtle)",
  borderRadius: "10px",
  padding: "48px 24px",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: "8px",
  color: "var(--text-secondary)",
};

const smallBtnStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  padding: "6px 12px",
  borderRadius: "6px",
  border: "1px solid var(--border-subtle)",
  background: "transparent",
  color: "var(--text-primary)",
  fontSize: "12.5px",
  fontWeight: 500,
  cursor: "pointer",
  textDecoration: "none",
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "7px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border-color-light)",
  background: "var(--bg-primary)",
  color: "var(--text-primary)",
  fontSize: "12.5px",
  outline: "none",
};

const labelStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "5px",
  fontSize: "12px",
  color: "var(--text-secondary)",
};

const menuItemStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  width: "100%",
  padding: "7px 10px",
  borderRadius: "5px",
  border: "none",
  background: "transparent",
  color: "var(--text-primary)",
  fontSize: "12.5px",
  cursor: "pointer",
  textAlign: "left",
};

const modalOverlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0, 0, 0, 0.65)",
  zIndex: 200,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "16px",
};

const modalCardStyle: React.CSSProperties = {
  width: "100%",
  maxWidth: "480px",
  background: "var(--bg-card-solid)",
  border: "1px solid var(--border-color-light)",
  borderRadius: "10px",
  padding: "20px",
  boxShadow: "0 20px 50px rgba(0, 0, 0, 0.6)",
};
