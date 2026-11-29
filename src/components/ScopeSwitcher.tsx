"use client";

import { useState } from "react";
import { Building2, ChevronsUpDown, FolderKanban, Layers, Plus } from "lucide-react";
import { useHierarchy } from "@/context/HierarchyContext";
import { useCapBACAuth } from "@/context/CapBACAuthContext";
import Modal from "./Modal";
import { CreateCompanyForm } from "./console/CreateCompanyForm";

export default function ScopeSwitcher() {
  const {
    scope, activeCompanyId, activeCompanyName, activeWorkspaceId, activeProjectSlug, companies, workspaces, projects,
    setCompany, setWorkspace, setProject,
  } = useHierarchy();
  const { operator } = useCapBACAuth();
  const [dialog, setDialog] = useState<"switch" | "create" | null>(null);
  const [saving, setSaving] = useState(false);
  if (!activeCompanyId) return null;

  const workspace = workspaces.find(item => item.id === activeWorkspaceId);
  const project = projects.find(item => item.id === activeProjectSlug);
  const currentName = project?.name ?? workspace?.name ?? activeCompanyName;
  const ScopeIcon = scope === "project" ? FolderKanban : scope === "workspace" ? Layers : Building2;
  const availableProjects = scope === "company" ? projects : projects.filter(item => item.workspaceId === activeWorkspaceId);

  function choose(changeScope: (id: string) => void, id: string) {
    setDialog(null);
    changeScope(id);
  }

  return <>
    <button type="button" className="scope-switch-trigger" aria-haspopup="dialog" aria-expanded={dialog !== null}
      aria-label={`Switch scope, current ${scope} ${currentName}`} title={currentName} onClick={() => setDialog("switch")}>
      <ScopeIcon size={16} aria-hidden /><span>{currentName}</span><ChevronsUpDown size={14} aria-hidden />
    </button>
    {dialog && <Modal title={dialog === "create" ? "Create company" : "Switch scope"} onClose={() => !saving && setDialog(null)}>
      {dialog === "create" ? <CreateCompanyForm onCreated={() => setDialog(null)} onBusyChange={setSaving} /> :
        <div className="console-stack">
          <label className="console-label">Company
            <select aria-label="Company" className="form-input" value={activeCompanyId} onChange={event => choose(setCompany, event.target.value)}>
              {companies.map(company => <option value={company.companyId} key={company.companyId}>{company.name}</option>)}
            </select>
          </label>
          {workspaces.length > 0 && <label className="console-label">Workspace
            <select aria-label="Workspace" className="form-input" value={activeWorkspaceId ?? ""} onChange={event => event.target.value
              ? choose(setWorkspace, event.target.value) : choose(setCompany, activeCompanyId)}>
              <option value="">All workspaces</option>
              {workspaces.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          </label>}
          {availableProjects.length > 0 && <label className="console-label">Project
            <select aria-label="Project" className="form-input" value={activeProjectSlug ?? ""} onChange={event => event.target.value
              ? choose(setProject, event.target.value) : activeWorkspaceId
                ? choose(setWorkspace, activeWorkspaceId) : choose(setCompany, activeCompanyId)}>
              <option value="">All projects</option>
              {availableProjects.map(item => <option value={item.id} key={item.id}>{scope === "company"
                ? [workspaces.find(parent => parent.id === item.workspaceId)?.name, item.name].filter(Boolean).join(" / ")
                : item.name}</option>)}
            </select>
          </label>}
          {operator && <div><button type="button" className="console-button console-button-secondary" onClick={() => setDialog("create")}>
            <Plus size={15} aria-hidden /> New company
          </button></div>}
        </div>}
    </Modal>}
  </>;
}
