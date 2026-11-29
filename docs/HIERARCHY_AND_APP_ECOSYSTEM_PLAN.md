# Master Architecture: Company, Workspaces, Projects & BYOC App Ecosystem

> **Foundational Thesis (`GEMINI.md`)**: *"If AI existed first and traditional business software had never been invented, how would a company (big or small) be constructed?"*  
> Econara is the **Universal Enterprise Operating Kernel / OS**. Third-party applications (CRMs, dispatch systems, trading desks) are the software packages running on top of it where human operators spend their working day, backed by the shared World Model, CapBAC security bounds, and cryptographic ledger.

---

## 1. The Three-Tier Scoping Hierarchy

```mermaid
flowchart TD
    subgraph Company["1. COMPANY (Sovereign Entity)"]
        C_STATE["Root World Model & Ledger\nRoot Ed25519 Identity\nCompany-Wide Resource Pools"]
    end

    subgraph Workspaces["2. WORKSPACES (Business Units / Product Lines)"]
        W1["Workspace A: EMEA Regional Ops\n• Scoped Resource Allocation\n• Domain CapBAC Roles\n• Workspace Event Stream"]
        W2["Workspace B: Autonomous Fleet\n• Scoped Resource Allocation\n• Domain CapBAC Roles\n• Workspace Event Stream"]
    end

    subgraph Projects["3. PROJECTS (Operational Endeavors / Multiplayer Spaces)"]
        P1["Project: Asia-EU Route Optimization\n• Discord-style Configured Channels\n• Installed 3rd-Party App Plugins\n• Live Presence & Real-Time Event Bus"]
        P2["Project: Q1 Freight Contract Settlement\n• Discord-style Configured Channels\n• Installed 3rd-Party App Plugins\n• Live Presence & Real-Time Event Bus"]
    end

    Company --> Workspaces
    W1 --> P1
    W1 --> P2
```

### A. Company (Sovereign Tenant)
- Root sovereign identity anchored to an Ed25519 root keypair and Genesis ledger block.
- Owns the total company resource pools (capital treasury, physical inventory, energy generation, compute clusters).
- Defines the dynamic ontology (dimensions, units, resource types).
- Governed by the Executive Cockpit (`/overview`, `/operations`, `/security`).

### B. Workspace (Business Unit / Product Line)
- A semi-independent operating arm (e.g., *EMEA Regional Ops*, *Autonomous Fleet Operations*, *Energy Trading Division*).
- Provides a platform-level scoping container:
  - Scoped resource quota/allocation drawn from the company pool.
  - Team membership with workspace-level CapBAC role bindings.
  - Workspace activity feed and event stream.
  - Installed workspace-wide third-party apps.

### C. Project (Goal-Oriented Operational Endeavor)
- The time-bounded, goal-oriented space where humans and autonomous agents work together daily (e.g., *Asia-EU Route Optimization*, *Q1 Enterprise Sales Pipeline*).
- Real-time multiplayer mission control: live presence indicators, streaming 5W1H actions, and OCC state footprint conflict alerts.
- **Discord-style Channel Configuration**: The project creator configures which standard primitive modules and 3rd-party apps appear in the project sidebar like channels.

---

## 2. Contextual Sidebar Navigation (Discord-Style Hybrid Model)

The left navigation replaces its contents contextually based on the active scope, topped by an enterprise breadcrumb / scope switcher:

```
┌────────────────────────────────────────────────────────┐
│  [🏢 Helios Energy] > [⚡ Nordic Grid] > [🎯 Route-EU]   │  ← Scope Switcher
├────────────────────────────────────────────────────────┤
│                                                        │
│  PROJECT NAVIGATION (Discord-Style Channels)           │
│                                                        │
│  ▼ STANDARD PRIMITIVES                                 │
│    # mission-control    (Live activity, presence, OCC) │
│    # resources-budget   (Scoped capacity allocation)   │
│    # agent-operations   (Active 5W1H capabilities)     │
│    # commitments-slas   (Bilateral contracts & proofs) │
│                                                        │
│  ▼ INSTALLED APPS (BYOC React Component Plugins)       │
│    ⚡ trading-terminal   (3rd-party market orderbook)   │
│    🗺️ dispatch-map       (3rd-party telematic map)      │
│    📊 crm-pipeline       (3rd-party customer pipeline)  │
│                                                        │
│  ▼ PROJECT GOVERNANCE                                  │
│    ⚙️ channel-settings   (Configure visible modules)    │
│    👥 team-access        (Project CapBAC role bindings) │
│                                                        │
└────────────────────────────────────────────────────────┘
```

---

## 3. Third-Party Apps & BYOC Component Plugin Architecture

The private pilot proposal specifies scoped installation grants, desktop placements, agent discovery and the server-side boundary for external code. Its staged delivery plan refines the original plugin sketch below. [Third-party app platform design](app-platform/README.md)

Third-party developers build domain-specific applications (e.g., "AI CRM", "Fleet Dispatch Map", "Energy Trading Desk") as **BYOC Component Plugins**:

1. **App Manifest (`AppDefinition`)**:
   - `id`, `name`, `version`, `author`, `icon`.
   - `targetScope`: `"company"` | `"workspace"` | `"project"`.
   - `requiredRoles`: CapBAC roles required to access the app.
   - `requiredCapabilities`: 5W1H kernel capabilities the app needs.
   - `componentUrl` / `componentSource`: Compiled React or Web Component bundle.
2. **App Shell & Embedding Runtime**:
   - Econara provides an isolated mount point (`<AppPluginContainer />`) that injects the scoped context (`appContext`):
     - `appContext.worldModel`: Scoped state reader/writer with automatic State Footprint OCC tracking.
     - `appContext.executeCapability(actionName, input)`: Direct 5W1H action invocation.
     - `appContext.events`: Real-time SSE event subscriptions filtered to the active container.
     - `appContext.user`: Active actor and verified CapBAC token.
3. **Ledger Ground Truth**:
   - Every app mutation flows directly through the Econara kernel primitives. The CRM doesn't have an isolated database—when it moves a deal to "Closed", the kernel reserves the inventory and writes to the ledger atomically.

---

## 4. Multiplayer Mission Control & Real-Time Presence

When multiple operators open the same Project or Workspace:
- **Live Presence Bar**: Avatars show active human operators and autonomous agents in the project.
- **Real-Time Event Stream**: Live actions executed by agents (or humans) stream instantaneously via SSE.
- **OCC Contention Alerts**: If an operator or agent attempts to mutate state overlapping with an active operation ($W_A \cap (R_B \cup W_B) \neq \emptyset$), the UI displays an optimistic concurrency notice with backward compensation status.

---

## 5. Five-Phase Implementation Roadmap

1. **Phase 1: Core Hierarchy Engine & Data Models**
   - Implement `Company`, `Workspace`, and `Project` entities in [`src/lib/hierarchy/`](file:///Users/nikhil/Desktop/Econara/src/lib/hierarchy/).
   - Implement namespaced state scoping, resource allocation rules, and CapBAC role inheritance.
2. **Phase 2: Contextual Navigation & Breadcrumb Scope Switcher**
   - Refactor [`src/components/navigation.tsx`](file:///Users/nikhil/Desktop/Econara/src/components/navigation.tsx) and [`src/components/Sidebar.tsx`](file:///Users/nikhil/Desktop/Econara/src/components/Sidebar.tsx) to support contextual replacement.
   - Add scope selector breadcrumb component.
3. **Phase 3: Project Mission Control & Discord-Style Channel Configuration**
   - Build dynamic project view with customizable module/channel layout.
   - Channel configuration drawer (enable/disable/reorder primitives and apps).
4. **Phase 4: Third-Party BYOC App Plugin Container & Embedding Runtime**
   - Build app manifest registry, plugin component loader, and typed SDK context injection.
   - Implement reference 3rd-party demo plugin (e.g. *AI CRM Deal Pipeline* or *Fleet Dispatch Map*).
5. **Phase 5: Real-Time Multiplayer Presence & OCC Alerting**
   - Wire heartbeat presence into runtime SSE stream.
   - Display active multiplayer avatars and live OCC contention banners.
