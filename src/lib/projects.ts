export interface ProjectItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  status: "active" | "standby" | "completed";
  health: "healthy" | "warning" | "idle";
  membersCount: number;
  updatedAt: string;
  gitRepo: string;
  productionUrl: string;
  framework: string;
  region: string;
  lastCommitMessage: string;
  lastCommitAuthor: string;
  lastCommitTime: string;
}

export const INITIAL_PROJECTS: ProjectItem[] = [
  {
    id: "ws-1",
    name: "Carbon Intelligence Substrate",
    slug: "carbon-intel",
    description: "Multi-tenant telemetry and emissions accounting pipeline",
    status: "active",
    health: "healthy",
    membersCount: 8,
    updatedAt: "10m ago",
    gitRepo: "econara/carbon-intel",
    productionUrl: "https://carbon-intel.econara.app",
    framework: "Next.js 15.5",
    region: "us-east-1 (N. Virginia)",
    lastCommitMessage: "feat(telemetry): optimize ingestion batch latency (-24ms)",
    lastCommitAuthor: "Naganikhil",
    lastCommitTime: "10m ago",
  },
  {
    id: "ws-2",
    name: "Supply Chain Reconciliation",
    slug: "supply-chain-rec",
    description: "Automated ledger balancing and cross-border vendor dispatch",
    status: "active",
    health: "healthy",
    membersCount: 14,
    updatedAt: "2h ago",
    gitRepo: "econara/supply-chain-rec",
    productionUrl: "https://supply-chain.econara.app",
    framework: "Node.js / Express",
    region: "us-west-2 (Oregon)",
    lastCommitMessage: "fix(ledger): reconcile duplicate vendor settlements",
    lastCommitAuthor: "Alex R.",
    lastCommitTime: "2h ago",
  },
  {
    id: "ws-3",
    name: "Enterprise Fleet Telematics",
    slug: "fleet-telematics",
    description: "Real-time route optimization and IoT sensor processing",
    status: "standby",
    health: "warning",
    membersCount: 5,
    updatedAt: "1d ago",
    gitRepo: "econara/fleet-telematics",
    productionUrl: "https://fleet.econara.app",
    framework: "Python / FastAPI",
    region: "eu-central-1 (Frankfurt)",
    lastCommitMessage: "chore(sensors): calibrate GPS polling interval to 500ms",
    lastCommitAuthor: "Elena M.",
    lastCommitTime: "1d ago",
  },
  {
    id: "ws-4",
    name: "Regulatory Compliance Engine",
    slug: "reg-compliance",
    description: "Audited reporting models aligned with international ESG standards",
    status: "completed",
    health: "idle",
    membersCount: 3,
    updatedAt: "3d ago",
    gitRepo: "econara/reg-compliance",
    productionUrl: "https://compliance.econara.app",
    framework: "Go / Gin",
    region: "ap-southeast-1 (Singapore)",
    lastCommitMessage: "refactor(audit): implement immutable block-hashed log audit",
    lastCommitAuthor: "Devon T.",
    lastCommitTime: "3d ago",
  },
];

export function getProjectBySlug(slug: string): ProjectItem | undefined {
  return INITIAL_PROJECTS.find((p) => p.slug === slug || p.id === slug);
}
