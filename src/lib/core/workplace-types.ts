export const workspaceSections = {
  overview: "Overview", projects: "Projects", approvals: "Approvals", resources: "Resources", workflows: "Workflows",
  commitments: "Commitments", files: "Files", apps: "Apps", team: "People & access", activity: "Activity", settings: "Settings",
} as const;

export type WorkPlace = {
  workspaceId: string;
  projectId?: string;
  view: string;
  app?: string;
  folder?: string;
  file?: string;
};
export type WorkDestination = { place: WorkPlace; title: string; section: string; href: string };
export type WorkPlaces = { recent: WorkDestination | null; start: WorkDestination | null };
