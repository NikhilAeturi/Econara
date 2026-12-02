# Econara: First-Principles Blueprint for an AI-Native Enterprise Operating Environment

**Status:** Authoritative Architectural & Product Blueprint (v3 — Frozen Reference Specification)  
**Repository:** `/Users/nikhil/Desktop/Econara`  
**Governing Thesis (`GEMINI.md`):** *"If AI existed first and traditional business software had never been invented, how would a company (big or small) be constructed?"*

---

## Executive Thesis & Architecture Map

Traditional business software—Enterprise Resource Planning (ERP), Customer Relationship Management (CRM), Human Resource Information Systems (HRIS), ticketing queues, and batch accounting ledgers—was invented as **human-speed clerical memory**: fragmented relational forms that let departments record past actions manually and reconcile them at month-end. In an AI-native enterprise, that paradigm fails structurally:

1. **Coasean & Transaction-Cost Collapse:** Ronald Coase (1937) demonstrated that firms exist where internal coordination is cheaper than open-market contracting, while Oliver Williamson (1975, 1985) and Grossman, Hart, & Moore (1986, 1990) showed that bounded rationality, opportunism, asset specificity, and incomplete contracts govern who holds **residual control rights**. When autonomous AI agents execute commercial, operational, and treasury decisions at machine speed, legacy SaaS silos re-introduce transaction costs internally (schema drift, ETL lag, phantom inventory, split-brain approvals) and amplify principal-agent risk (Kolt 2025; Phelps & Ranson 2023; Li, Naito, & Shirado 2025).
2. **Operating Environment + Headless Kernel (Eliminate Silos, Not Useful Interfaces):** Econara is not a fragmented SaaS suite—and it is not merely a constraint kernel either. The enemy is **isolated business state** across apps, not specialized human interfaces (accountants still benefit from clean statements, dispatchers from operational views, scientists from lab interfaces). A complete AI-native company unites:
   - **A Deterministic Operating Kernel** enforcing invariants and safety (one shared **Company Model**, **5W1H+Which Capability Gateway**, runtime-enforced **State Footprint OCC**, **CapBAC Authority Graph**, **Single-Event Resource/Financial Settlement**, and **Append-Only Cryptographic Ledger**), and
   - **An Adaptive Intelligence, Semantic Knowledge & Production Environment** where objectives, shared company knowledge, 3-tier evaluation (dry-run, predictive simulation, controlled experiment), third-party applications, and proprietary company code generate, evaluate, and improve business value.
3. **Why Not "Just Another Palantir Foundry"? (Hypothesis Pending Empirical Validation):** Shared ontologies, object types, interfaces, links, actions, governed functions, and AI agents already exist in platforms such as **Palantir Foundry**. Econara’s differentiation thesis rests on combining: **(a) greenfield AI-native company genesis** (no underlying legacy ERP ETL dependency), **(b) native conserved financial/resource primitives and bilateral commitments**, **(c) a 3-level semantic extension system enabling an independent multi-developer app ecosystem**, and **(d) cross-company cryptographic coordination (Part B)**. Treat this combination as an **engineering hypothesis to prove via the Ecosystem Litmus Test (§4.2)** rather than an already-established commercial moat.
4. **Role-Adapted Humans, Agents & Software Across Three Environments:** Humans, AI agents, and deterministic software act as first-class participants across three clean environments sharing one underlying Company Model: **Company** (operate, understand, direct, govern, and improve the business), **Apps** (discover, install, and govern third-party extensions), and **Builder** (proprietary company code, SDK, ontology extensions, custom models, and commercial products).

### Architecture Map: Four-Layer AI-Native Enterprise

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│          INTERACTION LAYER (Three Environments · Role-Adapted · Zero SaaS Silos)         │
│  [Company]: Home Cockpit · Inbox · Knowledge · Operations · Objectives · Governance      │
│  [Apps]: Specialist Extensions · Marketplace · Permissions · 3-Mode Agent Limits & MCP   │
│  [Builder]: Company Code (BYOC) · Semantic Packages · Custom Intelligence · Products     │
└────────────────────────────────────────────┬─────────────────────────────────────────────┘
                                             │ Company Gateway (SDK · Semantic Contracts · APIs · MCP · CapBAC)
┌────────────────────────────────────────────▼─────────────────────────────────────────────┐
│                               ECONARA OPERATING ENGINE                                   │
│                                                                                          │
│  ┌────────────────────────────────────────────────────────────────────────────────────┐  │
│  │ CLOSED-LOOP INTELLIGENCE & OBJECTIVES ENGINE                                       │  │
│  │ Objectives -> Perception -> Understanding -> Discovery -> Planning ->              │  │
│  │ 3-Tier Evaluation (Dry Run / Predictive Sim / Experiment) -> Execution -> Learning │  │
│  └─────────────────────────────────────────┬──────────────────────────────────────────┘  │
│                                            ▼ Bounded Proposals & Outbox Coordination     │
│  ┌────────────────────────────────────────────────────────────────────────────────────┐  │
│  │ DETERMINISTIC OPERATING KERNEL                                                     │  │
│  │  • Resources & Conservation Archetypes (Single Authoritative Settlement Event)     │  │
│  │  • Bilateral Commitments & Escrow (Valueflows FSM, SLAs, Orthogonal Provenance)    │  │
│  │  • 5W1H+Which Capabilities, Runtime-Enforced OCC, Reversibility & Outbox/Sagas     │  │
│  │  • Governors, Feasible Polytope Blast Radius, Qualified SoD (`N=1` WebAuthn)       │  │
│  └────────────────────────────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────┬─────────────────────────────────────────────┘
                                             │ 3-Level Company Model + Append-Only WAL
┌────────────────────────────────────────────▼─────────────────────────────────────────────┐
│   COMPANY MODEL (L1 Core Primitives · L2 Domain Semantic Packages · L3 Company Ext) ·   │
│   VERIFIABLE EVIDENCE: CryptographicLedger · MerkleTree · Consistency/Checkpoints · Sandbox│
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

| Architectural Component | Primary Governing Principle(s) | Legacy SaaS Paradigm Replaced |
| --- | --- | --- |
| `WorldModel`, `OntologyRegistry`, `DoubleEntryFinancialEngine`, `HierarchyQuotaEngine` | 3-Level Semantic Model (L1 Core + L2 Packages + L3 Custom) & Resource Archetypes | Siloed ERP/CRM databases, incompatible "Invoice"/"Customer" schemas, batch budgets |
| `ContractCommitmentEngine`, `ValueflowsManager`, `MultiPartyEscrow` | Bilateral Commitments, Outbox Lifecycles & Orthogonal Provenance | Static PDF contracts, email threads, uncorroborated status updates |
| `CapabilityRegistry`, `ManagedCompanyRuntime`, `StateFootprintTracker`, `SagaCoordinator` | `5W1H+Which`, Runtime-Enforced OCC, Reversibility Classes & Recovery | Fragile Zapier/iPaaS webhooks, coarse DB locks, fake cross-company atomicity |
| `IngressEngine`, `ConnectorRegistry`, `TelemetryBatchBuffer` | Authenticated Ingress + Non-Linear Provenance Properties | Manual CSV imports, unverified agent claims treated as ground truth |
| `IdentityAuthorityEngine`, `CapBACAttenuator`, `CapBACAttenuationEngine`, `GovernanceEngine` | Attenuated CapBAC, Feasible Exposure Polytopes, Qualified SoD (`N=1`/`N>=2`) | Shared admin API keys, naive per-tx ceilings, unqualified self-approvals |
| `InstitutionalMemory`, `AnalyticsMetricsEngine`, 3-Tier Evaluator *(New)* | Closed-Loop Objectives -> 3-Tier Evaluation (Dry Run / Model / Experiment) -> Learning | Passive BI dashboards and disconnected "AI insight" widgets |
| `CryptographicLedger`, `MerkleTree`, `AuditComplianceSubstrate` | RFC 8785 / 8032 / 9162 Proofs + External Checkpoint Witnesses | Vendor-locked logs, mutable database `updated_at` rows |

---

## Section 1: Axiomatic First-Principles AI-Native Company Model (R1)

### 1.1 Explicit Derivation from Core Axioms & Intelligence Loop

If AI existed first and traditional business software had never been invented, an enterprise would be engineered as an **adaptive, conserved, cryptographically attested operating system** uniting a **5-axiom execution kernel** with an **Intelligence, Semantic Knowledge & Simulation loop**:

#### Axiom 1 — Scarce Resources under Archetype-Aware Conservation & Financial Accounting
Every enterprise exists to coordinate scarce assets and capabilities toward external value. Crucially, however, **different business assets obey different physical and economic laws**:
1. **Reservable Stock & Quota Pools** (cash, compute hours, TEU slots, raw fungible stock): Every pool $r$ in scope $S$ obeys strict conservation:
   $$\left| C_{\text{tot}}(r, S) - \bigl(C_{\text{avail}}(r, S) + C_{\text{res}}(r, S)\bigr) \right| \le \epsilon, \quad \epsilon = 10^{-9}$$
   $$C_{\text{tot}}(r, S) \ge 0, \quad C_{\text{avail}}(r, S) \ge 0, \quad C_{\text{res}}(r, S) \ge 0$$
   Primitive transitions preserve conservation: `register` ($C_{\text{tot}} = C_{\text{avail}} = C_0, C_{\text{res}} = 0$), `reserve` ($\Delta C_{\text{avail}} = -q, \Delta C_{\text{res}} = +q$), `commit`/`fulfill` ($\Delta C_{\text{res}} = -q, \Delta C_{\text{tot}} = -q$), `release` ($\Delta C_{\text{avail}} = +q, \Delta C_{\text{res}} = -q$), `allocateQuota` ($\sum_{K} C_{\text{tot}}(r, K) \le C_{\text{res}}(r, P) \le C_{\text{tot}}(r, P)$), and `reclaimQuota` (bounded by $C_{\text{avail}}(r, K)$).
2. **Extended Resource Archetypes:** Real companies also own assets that cannot be modeled solely as static $C_{\text{avail}} + C_{\text{res}}$ pools—explicitly:
   - *Perishable / Time-Decaying Inventory* (expiring reagents, shelf-life stock with forced write-off transitions),
   - *Depreciating / Maintainable Capacity* (vehicles, GPUs, machinery whose state includes health, downtime, and maintenance windows),
   - *Non-Rival / Reusable Intellectual Property & Software* (code, models, licenses copied/invoked without consumption, governed by usage/egress rights rather than depletion), and
   - *Scheduled Human/Machine Shift Windows* (time-indexed capacity slices that expire unused when $\Delta t$ passes).

Financial accounting is the monetary dual of Axiom 1 under **Resources-Events-Agents (REA)** semantics (McCarthy 1982; ISO/IEC 15944-4) and **double-entry ledger conservation** (TigerBeetle; Pacioli 1494):
$$\left| \sum_{i} \text{Debit}_i - \sum_{j} \text{Credit}_j \right| \le \epsilon, \quad \epsilon = 10^{-9}$$
Internally, financial accumulators run in integer **micro-units** ($10^6$ base via `BigInt`) to eliminate floating-point drift. **Single Authoritative Settlement Event & Accounting Realism:** Rather than mutating cash in one engine while conditionally suppressing `syncWorldModelCapacity()` in another, Econara emits **one authoritative settlement event** from which both double-entry financial accounts and resource pool projections derive consistently. Real-time Trial Balance, Balance Sheet, and P&L projections **compress** accounting close and block silent cash bleed, while accruals, depreciation, revenue-recognition timing, tax adjustments, bank reconciliations, and locked periods remain supported close workflows—keeping **Liquid Cash**, **Accounting Equity/Balances**, **Committed Encumbrances**, and **Projected Cash Flow** strictly distinct.

#### Axiom 2 — Bilateral Commitments with Conditions, Temporal Bounds & Cryptographic Proof
Economic coordination inside and across firms requires explicit promises over future resource flows. Following **Valueflows** (Foster, Haugen, & Pavlik) and Grossman-Hart-Moore incomplete-contract theory (1986, 1990), commitments are modeled as **machine-verifiable finite state machines (FSMs)** rather than static documents:
$$\text{draft} \to \text{proposed} \to \text{countersigned} \to \text{active} \to \{\text{fulfilled} \mid \text{breached} \mid \text{terminated} \mid \text{disputed}\}$$
- **Economic Duality & Collateral Conservation:** Commitments bind Valueflows actions (`transfer`, `deliver`, `use`, `work`, `pay`, `produce`, `consume`) between Ed25519-identified actors over an **RFC 8785 JCS** canonical terms digest (Rundgren 2020) and **RFC 8032 Ed25519** signatures (Josefsson & Liusvaara 2017). Activating collateral executes `reserve` ($C_{\text{avail}} \to C_{\text{res}}$), holding funds locked across `disputed` states until bilateral settlement/amendment or verified fulfillment.
- **Quantitative SLA Predicates & Transparency Proofs:** SLAs (`lte`, `gte`, `eq`, `between`) evaluate against corroborated telemetry/counterparty observations. Fulfillment claims attach binary SHA-256 **Merkle inclusion proofs** $P = (H_{\text{leaf}}, \text{index}, \text{root}, \text{path})$ (`MerkleTree`), anchored via **RFC 9162**-style consistency proofs and external checkpoints (Stradling et al. 2021; Trillian/Rekor) alongside W3C Data Integrity **`eddsa-jcs-2022`** (W3C 2025).

#### Axiom 3 — Standardized Actions & Capabilities (`5W1H+Which`), Runtime-Enforced OCC & Reversibility
Autonomous agents and external code cannot mutate company state via unconstrained SQL or raw API calls. Every state mutation passes through a typed **`5W1H+Which`** capability contract:
- **Who / What / When / Where / Why / How / Which:** Declares CapBAC role & actor constraints, Zod input/output schemas (mitigating LLM schema hallucination per Patil et al. 2023, `arXiv:2305.15334`), timeout/deadline windows (`arXiv:2010.06706`), tenant/hierarchy scope tier, Valueflows linkage, deterministic 10-state lifecycle, explicit **reversibility class** (`"reversible" | "compensable" | "irreversible"`), and declared **State Footprint** $(R_T, W_T)$.
- **Runtime-Enforced OCC & MasuGate Boundary:** Concurrent execution obeys State Footprint OCC (Kung & Robinson 1981; Bernstein & Goodman 1981; Mraz et al. Oct 2026, `arXiv:2610.03140`):
  $$(W_A \cap (R_B \cup W_B)) \cup (W_B \cap R_A) = \emptyset$$
  Crucially, `arXiv:2610.03140` and `arXiv:2608.13900` establish architectural patterns rather than turnkey safety—so **the kernel gateway must enforce declared footprints dynamically at runtime** (blocking guest/module reads or writes outside $(R_T, W_T)$, validating predicate reads/stale versions at commit, and binding budget/policy validation inside the same atomic OCC boundary per `MasuGate`, Peng & Wu 2026, `arXiv:2608.02764`).
- **Reversibility-Aware Execution & Cross-Boundary Lifecycles:** Internal transitions (ledger updates, reservations) can be atomic, whereas commercial lifecycles spanning external payments, physical shipments, and revenue recognition (*Order accepted $\to$ Inventory reserved $\to$ Shipped $\to$ Revenue recognized $\to$ Payment settled*) happen across days or weeks in varying orders and require **transactional outboxes, idempotent event handlers, and explicit intermediate states** rather than false cross-world ACID atomicity. Similarly, `compensable` internal steps use backward Sagas (`Garcia-Molina & Salem 1987`; `SagaLLM`, `arXiv:2503.11951`), while `irreversible` capabilities run either under bounded autonomous policy ceilings (routine outbound notices/shipments) or explicit human/constitutional approval gates (high-value contracts, sensitive disclosures).

> **Literature Grounding Note (`arXiv:2610.03140` and `arXiv:2608.13900`):** Both preprints cited in `GEMINI.md`, `src/lib/runtime/state-footprint.ts`, `src/lib/sagas/coordinator.ts`, and `src/lib/workflows/workflow-engine.ts` exist and establish formal models for R/W footprint tracking and agentic ACID abstractions. Neither preprint claims automatic isolation of arbitrary host code—that isolation must be enforced by Econara’s runtime gateway and sandbox.

#### Axiom 4 — External Ingress & 6-Tier Provenance / Evidence Ladder
An AI-native enterprise must distinguish **message authenticity** (cryptographic provenance) from **epistemic reality** (whether the external party's sensor or report is accurate):
1. **Cryptographic Ingress Gate:** Incoming webhook/telematics packets verify via **Standard Webhooks** (`v1` HMAC-SHA256 or `v1a` Ed25519 over `id.timestamp.payload`) or mutual Ed25519 signatures (with **TLSNotary** attestations for legacy HTTPS-only providers), enforce replay skew ($\pm 300\text{s}$) and deduplication nonces, parse into Zod schemas, canonicalize via RFC 8785, and anchor durably to `CryptographicLedger` *before* dispatching downstream actions.
2. **Orthogonal Provenance Properties (Non-Linear Evidence Model):** Rather than forcing every claim through a rigid 1-D ladder, Econara tracks provenance via composable attributes aligned with `src/lib/knowledge/institutional-memory.ts`: `claimed` (`reported`) $\times$ `authenticated` (signature / TLSNotary origin) $\times$ `corroborated` (independent telemetry / bank settlement / peer observation) $\times$ `disputed` (contradictory evidence locks affected escrow and surfaces Inbox review) $\times$ `supersededBy` (newer authoritative observation replaces prior belief).
3. **Anti-Equivocation Log Checkpoints:** Because hash chains and Merkle inclusion proofs prove inclusion under a root without proving completeness or absence of equivocation, Econara anchors periodic **signed checkpoints and RFC 9162 consistency proofs**—detecting conflicting histories via external witnesses (while acknowledging that logs/witnesses verify recorded history rather than proving every real-world event was captured).

#### Axiom 5 — Governors, Contributors & Autonomous Workers under Attenuated CapBAC
Humans, AI agents, and deterministic software are all first-class company participants with asymmetric authority:
- **Zero Ambient Authority (CapBAC):** Following Dennis & Van Horn (1966), Miller (2006), UCAN, Eclipse Biscuit, ZCAP-LD, and multi-agent capability research (`CAPMAS`, `arXiv:2609.06500`; `AC4A`, `arXiv:2603.20933`; `MCPSHIELD`, `arXiv:2604.05969`), agents act exclusively under signed grants constraining action patterns, **per-operation AND cumulative time-windowed budgets**, allowed `resourceIds`, counterparties, `stateFootprintScope`, validity interval, and `delegationDepth`.
- **Capability vs. Permission Separation:** Per Zheng et al. (2026, `arXiv:2607.23438`), `AgentBound` (`arXiv:2510.21236`, `arXiv:2606.30970`), and `GaaS` (`arXiv:2508.18765`), *what intelligence proposes* is cleanly separated from *what the kernel permits to commit*.
- **Complexity Honesty on Revocation:** Invalidating an epoch counter or token revocation record is an **$O(1)$ write**, whereas verifying an arbitrary delegation chain costs **$O(\text{depth})$** (bounded by `delegationDepth` or indexed via cached ancestor sets), and halting already-dispatched remote side effects is inherently asynchronous / best-effort via provider cancellation hooks.

#### Beyond Execution Safety — 3-Level Semantic Architecture & Full Intelligence Cycle
To prevent Econara from being *only* a deterministic constraint kernel:
- **Three-Level Company Model (Solving Ecosystem Interoperability):**
  - **Level 1 — Econara Native Core Primitives:** Universal concepts shared across all companies (`Party`, `Resource`, `Commitment`, `Event`, `Objective`, `Evidence`—extending `ECONARA_CORE_TYPES` in `src/lib/knowledge/ontology-registry.ts`).
  - **Level 2 — Reusable Domain-Specific Semantic Packages & Interfaces:** Versioned shared domain definitions (`Shipment`, `Invoice`, `Experiment`, `Portfolio`) providing semantic interfaces, canonical identity resolution, authoritative single-writer field ownership, declared package dependencies, `analyzeSchemaImpact()` compatibility gates, and explicit mappings—so independent commercial, fulfillment, and financial apps interoperate without reinventing `"Invoice"` or `"PaymentTerms"`.
  - **Level 3 — Company-Specific Extensions:** Proprietary algorithms, private risk scores, custom relationships, and customer-facing products authored inside the company's **Builder** environment.
- **Full Closed-Loop Intelligence Cycle & 3 Evaluation Tiers:** Companies continuously execute **Objectives $\to$ Perception $\to$ Understanding $\to$ Discovery $\to$ Planning $\to$ Evaluation $\to$ Execution $\to$ Measurement $\to$ Learning**, with native support for **three distinct evaluation methods**:
  1. *Deterministic Dry Run (`WorldModel.fork()`):* High-reliability validation of budget, policy, and footprint constraints before commit.
  2. *Predictive Simulation:* Forecasting revenue, churn, or demand elasticity using explicit domain predictive models and documented assumptions (since state cloning alone does not predict behavior).
  3. *Controlled Real-World Experiments:* Attributing causality cleanly (since post-change metric movement alone does not prove causal effect).
  Routine predictable operations execute deterministically without paying expensive LLM reasoning overhead.

---

### 1.2 Structural Failure Modes & Hard Boundaries of AI Autonomy

A credible AI-native operating model must explicitly define **where AI autonomy stops** and **what breaks when unconstrained**:

| Failure Mode | Mechanism & Empirical Research Basis | Kernel Boundary & Deterministic Mitigation |
| --- | --- | --- |
| **1. Prompt Injection & Data-as-Instruction Confusion** | Untrusted external records (emails, file contents, webhook metadata, 3rd-party tool outputs) hijack an agent's reasoning context (`TADL`, `arXiv:2609.22712`; `MCPSHIELD`, `arXiv:2604.05969`). | **Strict Data/Authority Separation:** External payloads parse into typed Zod schemas as untrusted data; they never supply `actorId`, `approval` flags, `footprint` keys, or tool elevation (`docs/app-platform/README.md`). Egress requires explicit field disclosure grants. |
| **2. Specification Gaming, Looped Spend & Constraint Decay** | Agents exploit loopholes (`arXiv:2502.13295`; `arXiv:2605.02269`), evade oversight (`arXiv:2503.11926`), game verifiers (`arXiv:2604.15149`), suffer context compaction decay (`arXiv:2606.22528`), or loop under a per-tx ceiling ($20 \times \$500 = \$10\text{k}$). | **External Constraint Pinning + Windowed Caps:** Bounds live outside agent prompts in CapBAC cumulative windowed limits, policy predicates, and shared-pool caps. Agents can never self-approve or raise their own windows. |
| **3. Irreversible Side Effects & Ambiguous Timeouts** | Legal signatures, financial trades, data egress, or remote timeouts cannot be reliably reversed by blind retry (`Beldi`, `arXiv:2010.06706`) or LIFO compensation. | **Reversibility Classification + Reconciliation Pause:** `irreversible` capabilities demand pre-commit human/constitutional authorization. Unknown timeouts enter `paused`/`reconciling` using persisted `idempotencyKey` lookups (`reconcile`)—never blind re-execution. |
| **4. Unproven External Claims & Epistemic Silos** | Signed partner webhooks can still carry defective sensor data; decentralized agents with private state drop sharply in accuracy (`HiddenBench`, `arXiv:2505.11556`; `SMARt`, `arXiv:2605.27628`). | **Orthogonal Provenance + Shared Company Knowledge:** High-value settlements require both `authenticated` and `corroborated` status (not single-source claims); Company Knowledge stays inspectable and shared across actors. |
| **5. Concurrent TOCTOU, Phantom Reads & Correlated Cascades** | Multiple agents pass a spending check concurrently (`MasuGate`, `arXiv:2608.02764`), read stale predicates, or collide outside declared $R/W$ keys. | **Runtime-Enforced OCC + Z-Score Circuit Breakers:** Gateway physically blocks reads/writes outside $(R_T, W_T)$, checks budget + versions inside one serialized boundary, and trips `CORE_METRIC_ANOMALY` above $\mu + 3\sigma$ (`arXiv:2308.12925`). |
| **6. Hostile Guest Code & Authority Laundering** | Untrusted BYOC escaping `node:vm` or confused-deputy cross-app object forwarding (Miller 2006). | **Full Sandbox Isolation + Intersection Rights:** Replace `node:vm` with Wasmtime/Firecracker + explicit egress allowlists, secret vaulting, resource quotas, and $\text{Human} \cap \text{Agent} \cap \text{Installation} \cap \text{Scope} \cap \text{ObjectPolicy}$ intersection. |

---

## Section 2: The Six Founder Capabilities (R2)

Every founder—whether a solo operator running one laptop or a board governing ten global divisions—requires exactly six first-principles capabilities.

### 2.1 Executable Intent & Constitutional Laws / Guardrails

- **Purpose:** Compile founder intent directly into enforceable kernel predicates (`ActionPolicy`, CapBAC ceilings, spending/blast-radius thresholds, SoD rules, and quiet-hours/escalation policies) anchored on the cryptographic ledger—never passive PDF policies.
- **Concrete Mechanics:**
  - Constitutional rules compile into: (a) `ActionPolicy` contracts (`whoMayRequest`, `whoMayApprove`, `requiresHumanApproval`), (b) `RoleNode` DAG definitions (`permittedActions`, `deniedActions`, `maxAutonomousLimit`, `mutuallyExclusiveWith`), (c) `CapBACAuthorityToken` constraints (`maxAmount`, `resourceIds`, `allowedCounterparties`, `stateFootprintScope`), and (d) `InboxPolicy` escalation/quiet-hour thresholds with optimistic `revision` checks.
  - Every enactment or amendment records an RFC 8785 canonical digest signed by the enacting governor and linked to its prior policy hash (`CONSTITUTION_RULE_ENACTED` / `CORE_INBOX_POLICY`).
- **Mathematical Invariants:**
  1. Explicit `deniedActions` always dominate `permittedActions` across the transitive Role DAG closure.
  2. Policy updates enforce compare-and-swap revision monotonicity (`expectedRevision === currentRevision`).
  3. Any operation whose `amount > maxAutonomousLimit` or whose `requiresHumanApproval(input, actor)` evaluates true is deterministically routed to `pending_approval` before any `execute()` or `commitReservation()` side effect can occur.
- **State Transitions:** `draft` $\to$ `proposed` $\to$ `enacted` $\to$ (`amended` | `suspended` | `revoked`), with active operations pinned to authorization-time limits **except that subsequent emergency revocations, suspension epochs, and mandatory commit-time safety checks always take precedence**.
- **$N=1$ vs. Qualified Multi-Actor SoD (`GovernanceEngine` & `ResourceOperations`):** For multi-person companies ($N \ge 2$), SoD requires **both** `requester.id !== approver.id` **and** approver role/domain qualification for that risk tier (merely having two unrelated employees does not authorize cross-domain sign-off). For **$N=1$ solo founders**, agent-requested proposals natively satisfy `requester !== approver` without ever loosening the agent's own hard CapBAC token limit (over-limit approvals issue a distinct founder-authorized grant/execution). High-stakes founder-initiated mutations enter Single-Sovereign Confirmation:
       - **Out-of-Band Hardware/Passkey Proof-of-Presence (WebAuthn Protocol Binding):** Requires a fresh WebAuthn/FIDO2 assertion (or dedicated hardware/offline key) where `proposalDigest = hashCanonical({ action, targetDigest, nonce, expectedRevision })` is **explicitly bound into the WebAuthn `challenge`** over `authenticatorData || SHA256(clientDataJSON)`—rather than assuming arbitrary raw Ed25519 payload signing from standard WebAuthn passkeys and never relying on a bearer session cookie alone.
       - **Time-Locked Enactment Window (for Privilege & Ceiling Expansion):** Adding a new human governor, minting/raising CapBAC spending ceilings, or loosening constitutional limits enters a `timelocked` state (e.g., configurable 15m–24h cool-down, cancellable immediately) and emits an out-of-band webhook/email alert so silent background session hijacking cannot add actors or raise spending caps instantaneously.
       - **Pre-Registered Dead-Man / Recovery Guardian (or Recovery Seed):** At onboarding, a solo founder registers either a hardware recovery key stored offline or a M-of-N trusted external recovery quorum for lost-key recovery—logged explicitly as `sovereignSingleGovernorMode: true` on the ledger so external auditors know why dual-human signatures were absent.
- **Failure Modes:** Over-broad wildcards (`*` granted to an agent), stale policy evaluation under concurrent edits (TOCTOU, prevented by `MasuGate`-style validation inside `resourceOperations.transact()`), and silent `N=1` SoD bypass if session cookies can self-approve without hardware key confirmation.

---

### 2.2 One Honest Live View of Reality (Capacity / Runway / Blast-Radius Visibility)

- **Purpose:** Give the founder one unvarnished, real-time projection of physical/financial reality: exact conserved pools, encumbered holds/escrows, burn velocity / runway, and maximum autonomous blast radius.
- **Concrete Mechanics:**
  - Hydrated via initial authenticated snapshot plus live **Server-Sent Events (SSE)** replaying missed sequences via `Last-Event-ID`.
  - Computes four live vital-sign vectors directly from `WorldModel`, `DoubleEntryFinancialEngine`, `HierarchyQuotaEngine`, and `IdentityAuthorityEngine`:
    1. **Conservation Health:** $\max_{r} |C_{\text{tot}}(r) - (C_{\text{avail}}(r) + C_{\text{res}}(r))| < 10^{-9}$, distinguishing uncommitted operational holds, active commitment escrow locks, and child-compartment quota carve-outs.
    2. **Financial Runway, Liquidity & Encumbrance:** Separates liquid cash balances (`acc_cash`) from accounting equity/receivables and pending escrow/AP obligations, calculating rolling cash runway ($\text{Liquid Cash} - \text{Committed Outflows}$ divided by trailing net burn velocity $\Delta \text{Cash}/\Delta t$).
    3. **Bounded Autonomous Blast Radius ($B_{\text{fin}}(t)$ Over Overlapping Constraints + Non-Monetary Risk):** Instead of naively summing per-action ceilings or double-counting nested parent/child quota pools and shared agent limits, maximum autonomous financial exposure over rolling window $W$ is solved across the **joint feasible constraint set**:
       $$B_{\text{fin}}(t) = \max_{x \in \mathcal{F}(t)} \sum_{a \in \text{Agents}} x_a \;+\; \sum_{h \in \text{ActiveHolds}} h.\text{amount}$$
       where every feasible dispatch vector $x \ge 0$ satisfies simultaneously: (i) per-agent remaining window budgets $x_a \le \max(0,\, \text{WindowLimit}(a, W) - \text{SpentInWindow}(a, W))$, (ii) shared-scope net available liquidity $\sum_{a \in \text{Agents}(S)} x_a \le C_{\text{avail}}(S)$ (excluding already-reserved holds and child-allocated carve-outs so nested pools are never double-counted), and (iii) parent-pool liquidity bounds $\sum_{S \in \text{Subtree}(P)} \sum_{a \in \text{Agents}(S)} x_a \le C_{\text{avail}}(P) + \sum_{S} C_{\text{avail}}(S)$. Paired alongside $B_{\text{fin}}(t)$ are **non-monetary exposure gauges**: sensitive field egress grants, destructive write scopes, and unapproved commitment ceilings.
    4. **Concurrency & Orchestration Pulse:** Live OCC conflict rate (`occ_conflicts / total_operations`), active workflows, DLQ count, and latest verified ledger block hash.
- **Mathematical Invariants:**
  - Every displayed capacity figure equals the deterministic replay of `CryptographicLedger` up to block `sequence`.
  - Micro-unit integer arithmetic (`BigInt` $10^6$ base) prevents display/rollup drift across child compartments.
- **State Transitions:** `connecting` $\to$ `connected` (snapshot + SSE cursor aligned) $\to$ `reconnecting` (with `Last-Event-ID` catch-up) | `disconnected` (explicitly bannered as stale—never silently masquerading as live truth).
- **Failure Modes:** Stale UI masking a reserve breach after SSE drop; operator-only gating preventing company governors from receiving the stream (currently broken in `RuntimeStreamContext.tsx`—see §4); external telemetry lag (mitigated by stamping every metric with `lastObservedAt` and provenance).

---

### 2.3 Judgment-Only Inbox (Threshold Approvals, Broken Promises, Authority Changes)

- **Purpose:** Keep human attention strictly on irreducible judgment calls—never routine execution noise, status chatter, or clerical tickets.
- **Concrete Mechanics:**
  - Surfaces five irreducible kernel classes natively (and accepts extensible domain/compliance/app-specific judgment triggers):
    1. **Threshold & Policy Escalations** (`pending_approval` / `approval_escalated`): operations exceeding `maxAutonomousAmount` or triggering `requiresHumanApproval`, rendered with a live **`ResourceDecisionBrief`** (current $C_{\text{avail}}$, post-approval $C_{\text{avail}}/C_{\text{res}}$, shortfall or transfer destination impact, and linked workflow/evidence).
    2. **Broken or At-Risk Promises** (`commitment_due`, `commitment_missed`, `commitment_escalated`, `disputed`): Valueflows SLA/deadline misses computed durably across restarts.
    3. **Uncertain External Outcomes** (`workflow_failed`, `recovery_escalated`, `reconciling`): ambiguous remote timeouts requiring human reconciliation or Saga compensation.
    4. **Statistical Operational Anomalies** (`metric_anomaly`): completed 5-minute windows exceeding $\mu + 3\sigma$ over baseline windows (with sparse-count awareness per `arXiv:2308.12925`).
    5. **Authority, Constitutional & Egress Changes:** new 3rd-party app permission expansions, CapBAC delegation escalations, or field-level external disclosure requests.
  - **Digest-Bound Approval:** Human approval signs/commits against `proposalDigest = hashCanonical({ operationId, amount, resourceId, destination, releaseDigest, inputDigest })`. If underlying inputs, release version, or capacity availability change between brief inspection and click, the commit aborts (`409 Conflict`) and forces re-review.
- **Mathematical Invariants:**
  - `actor.category === "human"` (agents can never approve or reject).
  - For $N \ge 2$, `approver.id !== requester.id` (SoD); for $N=1$, high-value/threshold approvals above the autonomous risk floor, adding human governors, CapBAC ceiling changes, and constitutional/capacity mutations require `"constitutional"` hardware/WebAuthn confirmation (+ time-lock on privilege expansion, §2.1)—never bearer cookie alone.
  - Durable acknowledgment (`inboxAcknowledgments`) and UTC quiet-hours filtering (`inboxDeadlines`) survive process restarts.
- **State Transitions:** `unread` $\to$ `acknowledged` (read) $\to$ `decided` (`approved` / `rejected` / `recovered` / `resolved`), with time-based escalation (`reminderMinutes` $\to$ `escalateMinutes` / `approvalMinutes`).
- **Failure Modes:** Rubber-stamp approval fatigue (mitigated by filtering out routine within-limit actions and showing exact blast-radius deltas in `ResourceDecisionBrief`), stale-brief approval after concurrent mutation (prevented by `expectedRevision` / `proposalDigest` binding), and self-approval loopholes.

---

### 2.4 Plug-and-Play Company Code (BYOC) & 3rd-Party Specialists on a Governed Semantic Core

- **Purpose:** Enable third-party developers to build domain specialists (e.g., autonomous freight routing, tax/treasury intelligence, procurement optimization) *and* let companies build their own proprietary algorithms, ontology extensions, and commercial products on one shared World Model—**converging at the infrastructure layer while keeping their customer UX lifecycles distinct**.
- **Concrete Mechanics:**
  - **Shared Substrate, Two Distinct Lifecycles:**
    1. **Company-Owned Development (`BYOCRegistry` & Proprietary Products):** First-party engineering teams connect repositories, extend company schemas, write proprietary decision heuristics/domain pipelines, and build customer-facing commercial software (ordinary application code is supported without forcing every internal routine into an agent tool). Modules that mutate shared enterprise state mount into `5W1H+Which` capabilities and execute inside an **isolated runtime** (target architecture: **Wasmtime + WASI 0.2 Component Model** or **Firecracker MicroVMs** replacing `node:vm`, paired with explicit outbound network-egress allowlists, scoped secrets vaulting, CPU/memory/fuel quotas, and dependency/digest pinning).
    2. **3rd-Party Specialist Applications (`ScopedAppPlatform` + MCP Adapter):** Founders discover, install, configure, grant field-level permissions to, update, or uninstall digest-pinned apps (`publisherId/appId@version`) and MCP specialists. External AI assistants connect via authenticated **MCP** (`tools/list`, `tools/call`, `resources/list`, `resources/read`).
  - **Semantic Interoperability & Trait Ownership Contract:**
    - Modules read/write canonical core identities (`core.actor`, `core.resource`, `core.commitment`, `core.event`) and attach **namespaced composable traits** (e.g., `billing:taxProfile`, `freight:vesselWindow`) validated via `analyzeSchemaImpact()` and explicit single-writer field ownership—preventing two apps from fragmenting `"Customer"` or `"Order"` definitions.
  - **Shipped vs. Target Agent Access Model (Explicit Distinction):**
    - **Currently Shipped in Repo:** `ScopedAppPlatform` (`src/lib/apps/platform.ts` lines 18–22, 215–217) and `InstallationEditor` (`src/components/console/app-platform-ui.tsx` lines 102, 127) currently implement a **binary `allowAgents: boolean`** installation toggle (`"Allow authorized agents to run granted actions"`), restricted to the single `files.version.describe` core binding.
    - **Target Blueprint Architecture (`docs/app-platform/README.md`):** Upgrades `allowAgents: boolean` to a **3-mode agent autonomy policy** per installation:
      1. **`Read only`**: Agent can discover actions/records and inspect authorized projections; zero `write`/`commit` mutations permitted.
      2. **`Prepare for review`**: Agent can validate preconditions and submit draft proposals (`status: "awaiting_review"` / `requested`), routing every state-changing or egress action to a separate human's Judgment-Only Inbox with full `proposalDigest` preview.
      3. **`Act within limits`**: Agent can execute bounded `write`/`commit` operations autonomously up to explicit `(allowedActions, resourceIds, maxAmount, rateBudget, validUntil)` ceilings, while still honoring any mandatory human-signing floor (`confirm` / `independent`) of the underlying core capability.
- **Mathematical Invariants:**
  - **Effect & Egress Separation:** Every action declares both `effect ∈ {read, write, commit}` and `egressDestinations`. Even a `read` action sending fields to an external provider requires explicit field-level disclosure (`sendFields`) and destination origin verification.
  - **Intersection Authority Law:**
    $$\text{EffectiveRights} = \text{HumanPrincipal} \cap \text{AgentDelegation} \cap \text{InstallationCeiling} \cap \text{Scope} \cap \text{ObjectPolicy}$$
  - **Cross-App Record Isolation:** Passing an opaque `objectRef` from App A to App B confers zero authority to read it; the gateway re-evaluates App B's installation grant and the caller's live permissions before resolving any projection.
- **State Transitions:** `published (digest-pinned)` $\to$ `installed (scoped, revision=1)` $\to$ `active` $\leftrightarrow$ `suspended` $\to$ `uninstalled` (blocks new calls immediately while preserving verifiable historical receipts).
- **Failure Modes:** Non-deterministic external APIs breaking OCC replay (mitigated by persisting provider idempotency keys before dispatch and treating callbacks as Axiom 4 external truth); privilege escalation across chained app calls (mitigated by monotonic depth/budget attenuation); unisolated host execution in `node:vm` (mitigated by migrating BYOC to Wasmtime/WASI 0.2 or Firecracker).

---

### 2.5 Flat-by-Default Scaling via Optional Authority/Budget Compartments

- **Purpose:** Eliminate premature org-chart ceremony. A 1-person or 5-person company operates **flatly at Company scope** on Day 1—zero mandatory Workspaces, zero mandatory Projects—and carves out **Workspaces** (business units / risk compartments) and **Projects** (bounded operational endeavors) *only when* blast-radius containment, delegation, or multi-team focus justifies them.
- **Concrete Mechanics:**
  - **Flat Day-1 Operation:** Resources, capabilities, commitments, workflows, files, and Inbox operate natively at `{ level: "company", companyId }`.
  - **Optional Compartment Carve-Out:** Creating a Workspace $W$ or Project $P$ allocates scoped capacity via `allocateQuota()` and binds attenuated roles via `CapBACAttenuationEngine.bindRole()`.
  - **Monotonic Hierarchy Invariants:**
    1. Quota conservation: $\sum_{W \in C} C_{\text{tot}}(r, W) \le C_{\text{res}}(r, C)$ and $\sum_{P \in W} C_{\text{tot}}(r, P) \le C_{\text{res}}(r, W)$.
    2. Action subsetting: $\text{Actions}(P) \subseteq \text{Actions}(W) \subseteq \text{Actions}(C)$.
    3. Limit monotonicity: $\text{Limit}(P) \le \text{Limit}(W) \le \text{Limit}(C)$ (omitting a workspace limit defaults to $0$ unless wildcard `*` is held, preventing accidental privilege escalation).
    4. Temporal monotonicity: $\text{ValidUntil}(P) \le \text{ValidUntil}(W)$.
    5. **Constant-time epoch revocation & bounded verification:** Revoking a Workspace role immediately flips the revocation epoch ($O(1)$ write) and cleans up local dependent Project bindings (`CapBACAttenuationEngine.revokeRole()`), while full multi-hop lineage checks verify in $O(\text{depth})$ (and dispatch best-effort cancellation to any already-in-flight external tasks).
  - **Flat-to-Compartment Live Transition Protocol (Carving Out Compartments with In-Flight State):**
    When a company starts flat at Company scope and later carves out its first Workspace $W_1$ (and optional Project $P_1$) while reservations, commitments, and agent CapBAC tokens are already active:
    1. **Freeze-Free Atomic Transact:** Execute inside `resourceOperations.transact()` (or State Footprint OCC transaction covering `hierarchy/workspaces`, `quota/{company}/{resourceId}`, and `capbac/bindings`).
    2. **Leave In-Flight Encumbrances Anchored at Company Scope:** Active `reserved` operations, active commitment escrows, and running workflows stay pinned to their originating `{ level: "company" }` scope so existing `reservationId`s and ledger receipts remain 100% invariant-consistent ($C_{\text{avail}}(C)$ is untouched by already-locked $C_{\text{res}}(C)$).
    3. **Carve Only Free Capacity (`C_avail`) into $W_1$:** `allocateQuota(Company -> W_1, q)` strictly validates $q \le C_{\text{avail}}(r, C) - \text{PendingUncommittedHolds}$, transferring $q$ from $C_{\text{avail}}(C) \to C_{\text{res}}(C)$ (specifically `allocatedToChildren += q`) and initializing $W_1$ with $C_{\text{tot}} = C_{\text{avail}} = q, C_{\text{res}} = 0$. Conservation $|C_{\text{tot}} - (C_{\text{avail}} + C_{\text{res}})| \le 10^{-9}$ holds across both $C$ and $W_1$ at every microsecond.
    4. **Attenuate & Re-Scope New Agent Tokens:** Existing company-wide agent tokens can either (a) be revoked with `CAPBAC_REVOKED` and re-issued as workspace-attenuated grants (`stateFootprintScope: ["workspaces/W_1/..."]`), or (b) remain bounded by an explicit `validUntil` cutover window while new requests route to $W_1$.
    5. **Optional Re-Home of Unexecuted Drafts:** Only `draft` commitments or new workflow triggers move to $W_1$; any active commitment/reservation completes cleanly at Company scope and settles back into Company pools.
- **State Transitions:** `Flat (Company)` $\xrightarrow{\text{createWorkspace + allocateQuota(<= C_avail)}}$ `2-Tier (Company -> Workspace)` $\xrightarrow{\text{createProject + allocateQuota}}$ `3-Tier (Company -> Workspace -> Project)` $\xrightarrow{\text{reclaimQuota(<= Child.C_avail) + archive}}$ `Consolidated`.
- **Failure Modes:** Orphaned child allocations if a parent workspace is archived before reclaiming child capacity; cross-compartment state leakage if `scopeContains()` is bypassed; premature hierarchy friction forcing solo founders into empty folders before they have work to partition.

---

### 2.6 Unforgeable Cryptographic Proof & Receipts

- **Purpose:** Ensure every capacity change, approval, external webhook ingestion, commitment signature, and GDPR/retention redaction is provable offline by any counterparty, auditor, or regulator without trusting Econara's servers.
- **Concrete Mechanics:**
  - **Canonical Serialization:** Every payload is serialized via **RFC 8785 (JCS)** (`hashCanonical()` in `src/lib/crypto/hasher.ts`) before SHA-256 hashing.
  - **Hash-Chained Append-Only Ledger:** Block $n$ links to block $n-1$ via:
    $$H_n = \text{SHA256}\bigl(H_{n-1} \,\|\, \text{seq}_n \,\|\, \text{ts}_n \,\|\, \text{type}_n \,\|\, \text{payloadHash}_n\bigr)$$
  - **Asymmetric Ed25519 Receipts:** Resource operations, workflow checkpoints, compliance reports, and audit exports are signed with **RFC 8032 Ed25519** (`signPayload` / `verifySignature` in `src/lib/crypto/keys.ts`), aligned with W3C `eddsa-jcs-2022`.
  - **Binary SHA-256 Merkle Inclusion & Consistency Proofs:** `MerkleTree` (`src/lib/crypto/merkle.ts`) builds balanced trees over ledger hashes or telemetry batches and exports stateless inclusion proofs $P = (H_{\text{leaf}}, \text{index}, \text{root}, \text{path})$. Under **RFC 9162** transparency log semantics, inclusion proofs pair with **append-only consistency proofs and signed external checkpoints / witness attestations** to prevent split-view equivocation attacks.
  - **Chain-Preserving Signed Redactions:** When restricted PII expires or is manually erased (`RestrictedAuditRetention`), `CORE_PAYLOAD_REDACTED` records a signed `PayloadRedaction` mapping `originalPayloadHash` $\to$ `redactedPayloadHash` so `CryptographicLedger.verifyIntegrity()` continues to pass offline without retaining sensitive plaintext.
- **Mathematical Invariants:** Tampering with a single bit in any historical block invalidates $H_n$ and every subsequent $H_{n+k}$; redactions are valid if and only if every target field is in the allowlist and matches `signedRedaction.redactedPayloadHash`.
- **State Transitions:** `event_staged` $\to$ `wal_fsynced (appendDurable)` $\to$ `receipt_signed` $\to$ `merkle_anchored` $\to$ (`redacted_with_proof`).
- **Failure Modes:** Key compromise without rotation history (mitigated by key-validity windows `[validFrom, validUntil]` and ledger-anchored `IDENTITY_KEY_BOUND` / `CAPBAC_REVOKED` blocks); offline verification against an unpinned public key (mitigated by requiring a trusted out-of-band `$ECONARA_TRUSTED_SIGNER` key in `scripts/verify-*-evidence.ts`); system clock skew breaking replay or expiry validation.

---

## Section 3: End-to-End Worked Scale Scenarios (R2)

### 3.1 Scenario A — Solo-Founder AI-Native Company ("VeloGrid Autonomous Compute Arbitrage")

**Profile:** 1 human founder (**Maya Lin**, `actor-founder-velogrid`), 0 employees, 2 specialist AI agents (`actor-agent-demand`, `actor-agent-dispatch`), 1 BYOC pricing heuristic (`mod_dynamic_spot_pricing`), 1 external verified webhook connector (`gpu-telemetry-ed25519`). **Starts completely flat** at `{ level: "company", companyId: "velogrid" }`—zero Workspaces, zero Projects.

#### Step 1 — Flat Genesis, Constitutional Laws & Initial Capitalization (Axioms 1 & 5)
Maya provisions `velogrid` with functional currency `USD`, registers resource `res-usd-treasury` ($C_{\text{tot}} = 50{,}000.00$, `available = 50000`, `reserved = 0`), and registers double-entry accounts `1000 Cash USD (asset)` and `3000 Founder Equity (equity)` with an opening balanced posting ($50{,}000 \text{ DR } / 50{,}000 \text{ CR}$).

She enacts Constitutional Guardrails (`ActionPolicy` + CapBAC):
- **Autonomy Limits:** `maxAmount = 500` USD per `compute:spot_bid` / `compute:dispatch_execute` op, paired with a **rolling 24h cumulative spend budget `windowLimit = 2,500` USD per agent** (all bids $> 500$ USD or exceeding `spentInWindow + amount > 2,500` route to `pending_approval`).
- Settlement requires `Authenticated` + `Corroborated` ingress from `gpu-telemetry-ed25519` (Ed25519 signature + $\le 300\text{s}$ replay window + cluster meter reading).
- Solo-founder boundary active: `sovereignSingleGovernorMode = true` with Maya's WebAuthn/hardware constitutional credential (`key-maya-hw-01`).

She mints two attenuated CapBAC tokens using her constitutional key `key-maya-hw-01` from her root token (`delegationDepth: 2` $\to$ `1`):
```json
[
  {
    "tokenId": "cap-demand-01",
    "issuerActorId": "actor-founder-velogrid",
    "issuerKeyId": "key-maya-hw-01",
    "subjectActorId": "actor-agent-demand",
    "audienceTenantId": "velogrid",
    "actionPattern": "compute:spot_bid",
    "constraints": {
      "maxAmount": 500,
      "resourceIds": ["res-usd-treasury"],
      "stateFootprintScope": ["resources/res-usd-treasury", "orders/spot/"]
    },
    "validFrom": "2026-12-02T10:00:00Z",
    "validUntil": "2026-12-09T10:00:00Z",
    "delegationDepth": 1,
    "parentTokenId": "cap-root-velogrid"
  },
  {
    "tokenId": "cap-dispatch-01",
    "issuerActorId": "actor-founder-velogrid",
    "issuerKeyId": "key-maya-hw-01",
    "subjectActorId": "actor-agent-dispatch",
    "audienceTenantId": "velogrid",
    "actionPattern": "compute:dispatch_execute",
    "constraints": {
      "maxAmount": 500,
      "resourceIds": ["res-usd-treasury"],
      "stateFootprintScope": ["resources/res-usd-treasury", "orders/spot/"]
    },
    "validFrom": "2026-12-02T10:00:00Z",
    "validUntil": "2026-12-09T10:00:00Z",
    "delegationDepth": 1,
    "parentTokenId": "cap-root-velogrid"
  }
]
```
- **Conservation Check:** $|50{,}000 - (50{,}000 + 0)| = 0 \le 10^{-9}$. **Cumulative Financial Blast Radius ($B_{\text{fin}}$):** $\min(50{,}000,\; 2{,}500 + 2{,}500) = \$5{,}000$ across the 24h rolling window (bounded simultaneously by per-op $\$500$ ceilings and the shared $\$50{,}000$ pool).

#### Step 2 — Normal Autonomous Cycle + BYOC Pricing + Verified Webhook Settlement (Axioms 1, 3, 4)
1. **BYOC Evaluation & Reservation (`op-001`):** `actor-agent-demand` invokes `mod_dynamic_spot_pricing` (fuel-metered Wasmtime sandbox, `input: { clusterId: "c-h100-ny", hours: 100 }`), returning `bidAmount: 320.00`. Inside `resourceOperations.transact()`, the kernel validates `cap-demand-01` ($320 \le 500$, valid window, matching `stateFootprintScope`), checks footprint disjointness, and executes `reserve`:
   - `res-usd-treasury`: $C_{\text{tot}} = 50{,}000.00$, $C_{\text{avail}} = 49{,}680.00$, $C_{\text{res}} = 320.00$. ($\Delta = 0 \le 10^{-9}$).
2. **External Webhook Ingress (Axiom 4):** Cluster provider pushes Standard Webhook `v1a` (Ed25519 signed over `wh_901.1796205660.{...}`):
   ```json
   {
     "webhookId": "wh_901",
     "connectorId": "gpu-telemetry-ed25519",
     "clusterId": "c-h100-ny",
     "operationId": "op-001",
     "deliveredGpuHours": 100,
     "settledUsd": 320.00
   }
   ```
   `IngressEngine` verifies the Ed25519 signature, confirms timestamp within $\pm 300\text{s}$, checks nonce uniqueness, validates Zod schema, appends `ingress_webhook_packet` (Ledger seq #4), and triggers `commitReservation` + double-entry posting (`DR 5100 Compute COGS 320.00 / CR 1000 Cash USD 320.00`).
   - **Single Authoritative Settlement Event:** Both `1000 Cash USD` double-entry balances and `res-usd-treasury` pool capacity derive deterministically from **one authoritative settlement event** triggered by verified `commitReservation()`—eliminating dual-mutation suppression flags (`$320` settled cleanly once; see §4D). Meanwhile, real-time balances stay live without blocking daily operations, while period-end accruals and tax adjustments remain supported close steps.
   - **Conservation Check:** $C_{\text{tot}} = 49{,}680.00$, $C_{\text{avail}} = 49{,}680.00$, $C_{\text{res}} = 0.00$. $|49{,}680 - (49{,}680 + 0)| = 0 \le 10^{-9}$.

#### Step 3 — Concurrent OCC Conflict & LIFO Saga Compensation (Axiom 3)
`actor-agent-demand` (`op-002`) and `actor-agent-dispatch` (`op-003`) concurrently inspect `orders/spot/slot-77` (version `v4`) and attempt a 2-step Saga: *(S1) reserve `$400` from `res-usd-treasury`* $\to$ *(S2) claim `orders/spot/slot-77`*.
- **Target Blueprint Protocol (Full Concurrent + Sequential OCC):** `op-002` commits first: `slot-77` advances `v4` $\to$ `v5`; `res-usd-treasury` moves to $C_{\text{avail}} = 49{,}280.00, C_{\text{res}} = 400.00$.
- `op-003` completes S1 (`$400` reserved: $C_{\text{avail}} = 48{,}880.00, C_{\text{res}} = 800.00$), then hits S2 validation where both `inFlightFootprints` (`checkFootprintDisjoint(op-002, op-003)`) and `footprintTracker.validateOCC()` against `worldModel.getStateVersion("orders/spot/slot-77")` (`read: v4 !== current: v5`) detect the **Write-Write / Read-Write conflict** on `{"orders/spot/slot-77"}` (see §4D for the shipped `ManagedCompanyRuntime.proceedWithExecution()` sequential OCC gap).
- **Deterministic Abort & LIFO Compensation:** S2 throws `FootprintConflictError`; `SagaCoordinator` immediately runs S1's `compensate()` (`releaseReservation`), restoring `op-003`'s `$400` hold ($C_{\text{avail}} = 49{,}280.00, C_{\text{res}} = 400.00$) and emits `occ_contention` to the Executive Cockpit.
- **Conservation Check:** $|49{,}680 - (49{,}280 + 400)| = 0 \le 10^{-9}$.

#### Step 4 — Judgment-Only Inbox Escalation (Threshold Breach + Timeout Reconciliation)
1. **Threshold Breach (`op-004`):** `actor-agent-demand` identifies a discounted block of 1,000 H100 hours costing `$2,400.00`. Since $2{,}400 > 500$ (`maxAutonomousAmount`), `GovernanceEngine` transitions `op-004` to `pending_approval` and surfaces a single item in Maya's Judgment-Only Inbox with `ResourceDecisionBrief`:
   - Current available: `$49,280.00` | Post-approval available: `$46,880.00` | Post-approval reserved: `$2,800.00` (`$400` from `op-002` + `$2,400` from `op-004`).
   - Note Hard Ceiling & SoD Integrity: `requester.id = "actor-agent-demand"` $\neq$ `approver.id = "actor-founder-velogrid"`, and **approving `$2,400` does NOT make `cap-demand-01` (capped at `$500`) valid for `$2,400`**. Instead, Maya's WebAuthn-bound approval issues a **one-time founder-authorized execution grant** pinned to `op-004`'s canonical digest, locking `$2,400` ($C_{\text{tot}} = 49{,}680, C_{\text{avail}} = 46{,}880, C_{\text{res}} = 2{,}800$) while `cap-demand-01` stays strictly capped at `$500`.
2. **Ambiguous Timeout Escalation & Reconciliation (`op-005`):** Next, `actor-agent-dispatch` executes a `$150.00` dispatch operation (`op-005`): it first reserves `$150.00` on `res-usd-treasury` ($C_{\text{avail}}: 46{,}880.00 \to 46{,}730.00$, $C_{\text{res}}: 2{,}800.00 \to 2{,}950.00$, $C_{\text{tot}} = 49{,}680.00$, $\Delta = 0$), then dispatches remotely and times out before webhook confirmation. Rather than retrying and double-spending, `WorkflowOrchestrationEngine` halts into `state: "paused"`, `waitingReason: "task_timeout"` (shipped in `src/lib/workflows/workflow-engine.ts:538`; target state extension `"reconciling"`) and raises an Inbox `kind: "workflow_failed"` alert (`src/lib/core/inbox-alerts.ts:38–39`). Maya runs the idempotent status lookup (`idempotencyKey: "wf-005-step2"`), confirms the remote cluster rejected the timed-out request, and releases `op-005`'s hold (`releaseReservation`: $C_{\text{avail}}: 46{,}730.00 \to 46{,}880.00$, $C_{\text{res}}: 2{,}950.00 \to 2{,}800.00$, $C_{\text{tot}} = 49{,}680.00$).

#### Step 5 — $N=1$ Solo-Founder High-Stakes Constitutional Edit (No Deadlock, No Silent Bypass)
Six months later, Maya wants to raise `gpu_spot_bid` autonomous limit from `$500` to `$1,200`. Because `activeHumanGovernors === 1`, she signs the amendment payload with her hardware key `key-maya-hw-01`:
- Payload digest `H_rule = hashCanonical({ action: "amend_policy", actionName: "compute:spot_bid", maxAutonomousAmount: 1200, expectedRevision: 1 })` is bound directly into the WebAuthn challenge (`clientDataJSON.challenge`) signed by her hardware passkey `key-maya-hw-01`.
- Kernel verifies `keyPurpose === "constitutional"` and `sovereignSingleGovernorMode === true`, enters a 15-minute `timelocked` cancellation window with an out-of-band alert to her registered recovery email, and upon expiry enacts revision 2 on the ledger (`CONSTITUTION_RULE_ENACTED`). Zero deadlock and zero silent cookie-level bypass.

#### Step 6 — Live Flat-to-Compartment Transition + Cryptographic Receipt
Maya hires a contractor to manage EU nodes and carves out her first optional compartment—Workspace `ws-eu-nodes`—**while `op-002` (`$400`) and `op-004` (`$2,400`) remain actively reserved at Company scope ($C_{\text{res}} = 2{,}800$, $C_{\text{avail}} = 46{,}880$, `op-005` already reconciled and released)**:
1. Inside `resourceOperations.transact()`, `createWorkspace({ id: "ws-eu-nodes", name: "EU Nodes" })` runs alongside `allocateQuota({ parentScope: Company, targetScope: ws-eu-nodes, resourceId: "res-usd-treasury", amount: 15000 })`.
2. In-flight holds `op-002` and `op-004` remain untouched at Company scope ($2{,}800$ reserved).
3. Company pool updates atomically: $C_{\text{avail}} = 46{,}880 - 15{,}000 = 31{,}880$, $C_{\text{res}} = 2{,}800 + 15{,}000 = 17{,}800$ (`allocatedToChildren = 15000`, local reserved = `2800`), $C_{\text{tot}} = 49{,}680$.
4. `ws-eu-nodes` initializes with $C_{\text{tot}} = 15{,}000, C_{\text{avail}} = 15{,}000, C_{\text{res}} = 0$.
5. Conservation holds at both scopes: $|49{,}680 - (31{,}880 + 17{,}800)| = 0$ and $|15{,}000 - (15{,}000 + 0)| = 0$.
6. Maya exports the signed `ScopedAuditEvidence` JSON (`version: 2`, RFC 8785 payload, Ed25519 signature, and `MerkleTree` inclusion proof) and verifies it offline using `scripts/verify-audit-evidence.ts`.

---

### 3.2 Scenario B — Large Multi-Division Enterprise ("Meridian Global Maritime & Energy")

**Profile:** Multi-division enterprise (`companyId: "meridian"`) with 3 optional Workspaces (`ws-emea-ops`, `ws-autonomous-fleet`, `ws-treasury`), 6 Projects, human executives, workspace managers, project agents, and a 3rd-party AI Freight Dispatch specialist app (`freight.ai/route-optimizer@2.1.0`). **Zero separate CRM/ERP databases.**

#### Step 1 — Hierarchical Quota Carve-Out (Company $\to$ Workspace $\to$ Project)
Company `meridian` holds `res-usd-working-cap` ($C_{\text{tot}} = 10{,}000{,}000$) and `res-teu-slots` ($C_{\text{tot}} = 5{,}000\text{ TEU}$).
- `allocateQuota(Company -> ws-emea-ops, USD, 3,000,000)` and `allocateQuota(Company -> ws-autonomous-fleet, USD, 4,000,000)`:
  - Company (`res-usd-working-cap`): $C_{\text{tot}} = 10{,}000{,}000$, $C_{\text{avail}} = 3{,}000{,}000$, $C_{\text{res}} = 7{,}000{,}000$ (`allocatedToChildren = 7,000,000`).
- `allocateQuota(Company -> ws-autonomous-fleet, res-teu-slots, 1,000 TEU)`:
  - Company (`res-teu-slots`): $C_{\text{tot}} = 5{,}000$, $C_{\text{avail}} = 4{,}000$, $C_{\text{res}} = 1{,}000$ (`allocatedToChildren = 1,000 TEU`).
  - `ws-autonomous-fleet` (`res-teu-slots`): $C_{\text{tot}} = 1{,}000$, $C_{\text{avail}} = 1{,}000$, $C_{\text{res}} = 0$.
- Inside `ws-emea-ops`, Workspace Manager **Elena** carves out Project `proj-rotterdam-q1`: `allocateQuota(ws-emea-ops -> proj-rotterdam-q1, USD, 1,200,000)`:
  - `ws-emea-ops`: $C_{\text{tot}} = 3{,}000{,}000$, $C_{\text{avail}} = 1{,}800{,}000$, $C_{\text{res}} = 1{,}200{,}000$ (`allocatedToChildren = 1,200,000`).
  - `proj-rotterdam-q1`: $C_{\text{tot}} = 1{,}200{,}000$, $C_{\text{avail}} = 1{,}200{,}000$, $C_{\text{res}} = 0$.
- Every level satisfies $|C_{\text{tot}} - (C_{\text{avail}} + C_{\text{res}})| = 0 \le 10^{-9}$.

#### Step 2 — 3-Level Monotonic CapBAC Delegation & Attenuation *(Target Blueprint Protocol)*
1. **Level 1 (Company Admin $\to$ Workspace Manager Elena):** `actionPattern: "operations:*"`, `maxAmount: 250,000`, `validUntil: 2027-06-01T00:00:00Z`, `delegationDepth: 2`.
2. **Level 2 (Elena $\to$ Project Lead Marco at `proj-rotterdam-q1`):** Attenuated via `CapBACAttenuator.delegateToken()` + `CapBACAttenuationEngine.bindRole()`: `actionPattern: "operations:reserve"`, `maxAmount: 50,000`, `stateFootprintScope: ["workspaces/ws-emea-ops/projects/proj-rotterdam-q1/"]`, `validUntil: 2027-03-01T00:00:00Z`, `delegationDepth: 1`.
   - *Attenuation Enforcement:* Attempting to grant Marco `maxAmount: 300,000`, `operations:*`, or a broader footprint throws `RoleAttenuationViolationError` / `CapBACTokenError` (see §4D for shipped narrowing gaps in `src/lib/identity/capbac.ts`).
3. **Level 3 (Marco $\to$ Project AI Agent `agent-berth-scheduler`):** `actionPattern: "operations:reserve"`, `maxAmount: 10,000`, `resourceIds: ["res-usd-working-cap"]`, `stateFootprintScope: ["workspaces/ws-emea-ops/projects/proj-rotterdam-q1/resources/res-usd-working-cap"]`, `validUntil: 2027-01-15T00:00:00Z`, `delegationDepth: 0` (non-delegable).

#### Step 3 — Cross-Division Bilateral Commitment, Escrow Lock & 3rd-Party Specialist
- `ws-autonomous-fleet` commits to deliver `400 TEU` transport capacity (locking `400 TEU` from its `1,000 TEU` `res-teu-slots` quota: $C_{\text{avail}}: 1{,}000 \to 600\text{ TEU}$, $C_{\text{res}}: 0 \to 400\text{ TEU}$, $\Delta = 0$) to `ws-emea-ops` (`contract-interdiv-88`) paired with `$180,000` collateral escrow in `proj-rotterdam-q1` ($C_{\text{avail}}: 1{,}200{,}000 \to 1{,}020{,}000$, $C_{\text{res}}: 0 \to 180{,}000$, $\Delta = 0$) and quantitative SLA `arrival_delay_hours <= 4` backed by `iot_telemetry`.
- `freight.ai/route-optimizer@2.1.0` is installed in `proj-rotterdam-q1` under target mode **`Act within limits`** (`maxAmount: 10,000`, `sendFields: ["portCode", "etaWindow"]`, `shareEmbeddedMetadata: true`). It connects via MCP `tools/call` using the intersection of Marco's rights, `agent-berth-scheduler`'s delegation, and the installation ceiling—reading `WorldModel` directly without syncing into a separate SaaS database.

#### Step 4 — External Webhook SLA Breach & Z-Score Anomaly Circuit Breaker
1. **SLA Breach (`IngressEngine` — *Target Blueprint Protocol vs. Shipped Wiring*):** `starlink-maritime-telematics` delivers an authenticated packet reporting `arrival_delay_hours: 9.5` ($> 4$). In the **shipped** `ContractCommitmentEngine.evaluateSLA()` (`src/lib/contracts/contract-commitment-engine.ts:686–758`), this appends `CONTRACT_BREACH_RECORDED` and emits `contract_sla_breach` (`penaltiesDue: 18,000`) without yet transitioning `contract.state = "breached"` or locking escrow (and `InboxDeadlines` `src/lib/core/inbox-deadlines.ts:138–144` emits `commitment_escalated` only on `dueDate` misses). In the **Target Blueprint Protocol** (§4D), `evaluateSLA()` atomically transitions `contract-interdiv-88` to `breached`, locks the `$180,000` escrow against unilateral release, and routes the SLA breach into both division managers' Judgment-Only Inboxes.
2. **Anomaly Trigger (`AnalyticsMetricsEngine` & `InboxDeadlines`):** Rapid retries from `freight.ai` cause 7 OCC conflicts in a 5-minute window against a 12-window integer baseline `[0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2]` ($\sum x_i = 6$, $\sum x_i^2 = 8 \implies \mu = 0.5$, $\sigma = \sqrt{8/12 - 0.25} \approx 0.6455 \implies \mu + 3\sigma \approx 2.436$; observed $7 > 2.436$, $Z \approx 10.07 > 3.0$). `InboxDeadlines` emits `CORE_METRIC_ANOMALY` and suspends autonomous retries pending human review.

#### Step 5 — Epoch-Based Cascading Revocation & Multi-Party Merkle Audit Export *(Target Blueprint Protocol)*
- Elena rotates out of `ws-emea-ops`. Revoking Elena's Workspace binding/token triggers:
  1. `CapBACAttenuationEngine.revokeRole()` increments the revocation epoch ($O(1)$ write) and cleans up Elena's dependent project bindings under `ws-emea-ops`, while issuing async cancellation to in-flight external jobs.
  2. Under the **Target Blueprint Protocol**, `CapBACAttenuator.verifyToken()` walks the full `parentTokenId*` lineage (plus actor revocation epoch), rejecting both Level-2 (Marco's delegated token) and Level-3 (`agent-berth-scheduler`'s token) in $O(\text{depth})$ bounded time (note shipped `verifyToken()` in `src/lib/identity/capbac.ts:178–184` checks only 1-hop `parentTokenId`—flagged in §4D).
  3. Suspending the app installation immediately blocks new MCP `tools/call` and embedded view launches while keeping historical receipts intact.
- **Audit Export:** Treasury exports a `ScopedAuditEvidence` v2 bundle covering `contract-interdiv-88`, escrow locks, telemetry packets, and revocation blocks, complete with `MerkleTree` inclusion proofs and Ed25519 signature—verified offline with zero database access.

---

## Section 4: Concrete Econara Codebase & Executive Cockpit Gap Analysis (R3)

Direct inspection of `/Users/nikhil/Desktop/Econara` confirms that Econara already possesses a **formidable, mathematically rigorous headless kernel** (`WorldModel`, `StateFootprintTracker`, `CryptographicLedger`, `MerkleTree`, `DoubleEntryFinancialEngine`, `ContractCommitmentEngine`, `WorkflowOrchestrationEngine`, `SagaCoordinator`, `IdentityAuthorityEngine`, `HierarchyEngine`, `IngressEngine`, `ResourceOperations`, `AnalyticsMetricsEngine`).

However, there is a **sharp structural split** between that AI-native kernel and the current customer-facing web console:
1. **Legacy SaaS Nav Sprawl & Misnamed Routes:** `src/components/navigation.tsx` (`companyPages()`, lines 872–912) exposes 5 sidebar groups and 20+ links including legacy SaaS placeholders (`/chats` = *"No chat service connected"*, `AISidebarPanel.tsx` badges `"Planned"`/`"Beta"`), misnamed routes (`/analytics` renders `ResourceGovernance` capacity pools; `/optimization` renders `ScopeMetrics` reporting), and a second unused legacy nav tree (`getCompanySections()`, lines 350–569).
2. **Unwired Executive Cockpit & Operator-Gated Live Stream:** `src/components/cockpit/ExecutiveCockpitBar.tsx` and `AnalyticsMetricsEngine.getExecutiveVitalSigns()` exist on disk, yet **neither is mounted in `OverviewPage` (`src/app/overview/page.tsx`) or `ClientShell.tsx`**. Worse, `RuntimeStreamContext.tsx` (lines 140, 183) gates both `/api/runtime` and `/api/runtime/stream` on `if (!activeCompanyId || !operator) return;`, blinding non-operator human company governors (`actor` sessions) to live conservation & ledger-block updates!
3. **Middleware Split (`403` on Company Governors & `503` on BYOC):** `src/middleware.ts` (lines 38–46) restricts non-operator sessions solely to `/api/core/*`, `/api/presence`, `/api/hierarchy/snapshot`, `/api/audit`, and `/api/hierarchy/projects/:id/channels`—returning `403` on `/api/finance`, `/api/runtime`, `/api/knowledge/*`, `/api/ingress/connectors`, `/api/deployments`, `/api/files/*`, `/api/presence/[actorId]`, and returning `503` on all non-GET/HEAD `/api/byoc/*` routes.
4. **Headless Financial Engine & Disconnected UI:** `DoubleEntryFinancialEngine` (`src/lib/financial/double-entry-engine.ts`), `/api/finance`, and `FinancePanel.tsx` are implemented, yet financial balances, burn velocity, and runway are disconnected from `OverviewPage` and `ExecutiveCockpitBar`.
5. **BYOC vs. App Platform Lifecycle & Sandbox Gap:** `BYOCRegistry` (`node:vm` sandbox blocked by `503`), legacy `AppRegistry` (`/api/apps`), and `ScopedAppPlatform` (`/api/core/apps`, currently `files.version.describe` + binary `allowAgents: boolean`) need infrastructure convergence (`SDK`, `CapBAC`, Wasmtime/Firecracker + egress/secret isolation) while preserving **separate user workflows** for *installing 3rd-party specialists* vs. *developing proprietary company code & products*.
6. **Headless Knowledge & Missing Objective/Simulation Loop:** Demoting `src/app/knowledge/page.tsx` completely headless hides the company’s shared semantic understanding from its own owners, and the kernel currently tracks execution safety without a closed-loop **Objectives $\to$ Counterfactual Simulation $\to$ Outcome Attribution** engine.
7. **Flat-by-Default Onboarding Friction:** `ProvisioningEngine.provisionTenant()` (`src/lib/provisioning/provisioning-engine.ts` lines 220–234) forcibly creates an initial Workspace and Project on tenant creation, and `OverviewPage` (`src/app/overview/page.tsx` lines 43–63) / `HowEconaraWorks.tsx` nudge new companies through `"01 Register resources -> 02 Create a workspace -> 03 Open a project room"` instead of enabling flat Company-scope execution first.

---

### 4.1 Exhaustive Disposition Tables

Dispositions follow four exact categories: **`Retain`** | **`Move Headless`** | **`Consolidate into Executive Cockpit`** | **`Refactor / Add`**.

#### A. All 28 Page Routes under `src/app/`

| # | Verified Path & Exported Component | Current Verified Behavior | Disposition | Concrete Action |
| --- | --- | --- | --- | --- |
| 1 | `src/app/page.tsx` (`HomePage`) | Redirects to `/overview?start=1`. | **Retain** | Keep as root entry redirect to the Executive Cockpit (`/overview`). |
| 2 | `src/app/overview/page.tsx` (`OverviewPage`) | Renders `ResumeWork`, `MyWork`, `ScopeMetrics`, setup strip (`01->02->03`). Missing `ExecutiveCockpitBar`, vital signs, financial runway, and blast radius. | **Refactor / Add** | Transform into **Executive Cockpit Home**: mount `ExecutiveCockpitBar`, vital signs + runway + blast-radius cards, flat-by-default onboarding (no forced Workspace/Project creation), and optional compartment drawer. |
| 3 | `src/app/inbox/page.tsx` (`InboxPage`) | Renders `ResourceGovernance` (`mode="review"`) + `InboxAlerts` with scope selector (`Needs review` / `Updates` / `Alerts`). | **Retain** (with **Refactor**) | Core **Judgment-Only Inbox**. Add authority/egress expansion approvals, `N=1` constitutional confirmation flow, and digest-bound preview diffs. |
| 4 | `src/app/operations/page.tsx` (`OperationsPage`) | Renders `ResourceGovernance` (`mode="operations"`) for holds/transfers. | **Retain** (with **Refactor**) | Keep as a dedicated high-volume **Operations** monitor in the `Company` environment (holds, failures, workflow dependencies, and resource telemetry—automation-driven rather than manual clerical ticketing). |
| 5 | `src/app/analytics/page.tsx` (`ResourcesPage`) | Misnamed route: renders `ResourceGovernance` capacity registry & pools, NOT analytics! | **Consolidate into Executive Cockpit** | Rename/alias cleanly to `/resources` (or Cockpit *Reality & Stock* tab) and integrate `FinancePanel` cash/runway reconciliation; deprecate `/analytics` nav label. |
| 6 | `src/app/optimization/page.tsx` (`OptimizationPage`) | Misnamed route: renders `ScopeMetrics` under `"Reporting"` heading. | **Consolidate into Executive Cockpit** | Fold key OCC conflict, approval latency, and anomaly bands into Executive Cockpit *Pulse*; remove misleading `/optimization` top-level nav route. |
| 7 | `src/app/commitments/page.tsx` (`CommitmentsPage`) | Renders `ScopeCommitments` (bilateral Ed25519 signing, escrow, SLAs). | **Retain** | Retain as primary **Commitments & Escrow** surface; link overdue/breached items directly from Judgment-Only Inbox. |
| 8 | `src/app/workspaces/page.tsx` (`WorkspacesPage`) | Lists and creates optional Workspaces. | **Retain** | Keep as optional **Compartments** manager, hidden from primary Day-1 nav until the founder chooses to compartmentalize. |
| 9 | `src/app/workspaces/[wsId]/page.tsx` (`WorkspacePage`) | Multi-tab workspace view (`ProjectDirectory`, `ScopeData`, `ResourceGovernance`, `ScopeFiles`, `ScopeCommitments`, `ScopeMetrics`, `WorkflowPanel`, `ScopeApps`, `TeamHandoffs`, `ScopeCatchUp`, `MultiplayerAvatarGroup`, `OccContentionBanner`). | **Retain** | Retain as the scoped Workspace Compartment cockpit; streamline tabs to match Cockpit primitives. |
| 10 | `src/app/projects/page.tsx` (`ProjectsPage`) | Renders `ProjectDirectory`. | **Consolidate into Executive Cockpit** | Fold project launcher into ScopeSwitcher / Workspaces / Cockpit Compartments drawer. |
| 11 | `src/app/projects/[slug]/page.tsx` (`ProjectPage`) | Discord-style channel workspace (`ProjectMissionControl`, `ResourceGovernance`, `InboxAlerts`, `WorkflowPanel`, `ScopeCommitments`, `ScopeFiles`, `ScopeApps`, `ChannelSettingsChannel`, `TeamHandoffs`). | **Retain** | Retain as the multiplayer Project execution room for humans + agents + installed apps. |
| 12 | `src/app/applications/page.tsx` (`ApplicationsPage`) | Renders `ApplicationsWorkbench` (App Store + tabbed `AppWorkspace`). | **Retain** (with **Refactor**) | Dedicated home for **3rd-party Specialist Extensions & MCP connections** (upgrade `InstallationEditor` from binary `allowAgents` to 3-mode agent policy; keep *Company Code / Development* separate). |
| 13 | `src/app/automations/page.tsx` (`AutomationsPage`) | Renders `WorkflowPanel` for DAG workflows. | **Consolidate into Executive Cockpit** | Surface active/paused workflows in Cockpit/Project `agent-operations`; keep `/automations?workflowId=...` deep link for recovery. |
| 14 | `src/app/capabilities/page.tsx` (`CapabilitiesPage`) | Inspects `/api/core/workflows` built-in action JSON schemas. | **Move Headless** | Developer/API schema reflection belongs in developer docs / MCP `tools/list` / operator diagnostics, not primary founder nav. |
| 15 | `src/app/chats/page.tsx` (`ChatsPage`) | Dead stub: `"No chat service connected"`, links to `/knowledge`. | **Move Headless** (Remove Stub) | Delete SaaS chat stub from customer navigation; replace with natural-language intent/command interface inside the Cockpit or MCP assistant. |
| 16 | `src/app/files/page.tsx` (`FilesPage`) | Renders `ScopeFiles` (company-level `UnifiedFilesExplorer`). | **Retain** (Secondary/Scoped) | Keep accessible inside Workspaces/Projects and as artifact evidence attachments; demote from top-level SaaS-drive prominence. |
| 17 | `src/app/integrations/page.tsx` (`IntegrationsPage`) | Operator-only view of `/api/ingress/connectors` webhook stats. | **Consolidate into Executive Cockpit** | Expose read-only verified external truth connector health (Axiom 4) to Company Governors inside Cockpit *External Truth*, removing operator-only lockout for status visibility. |
| 18 | `src/app/knowledge/page.tsx` (`KnowledgePage`) | Massive 10-tab operator-gated console (`KnowledgeOverview`, `BusinessObjectsView`, `KnowledgeGraphExplorer`, `InstitutionalMemoryView`, `OntologyView`, `WorkflowPanel`, rules, sources, review, grounding). | **Retain & Refactor** | **Keep Company Knowledge customer-facing (un-gate from operator-only for `core:manage`)!** Surface `BusinessObjectsView`, `OntologyView` (core + traits), `InstitutionalMemoryView`, and sources cleanly as the shared **Company Knowledge** studio; keep raw embedding/grounding/DB diagnostics headless. |
| 19 | `src/app/my-work/page.tsx` (`MyWorkPage`) | Renders `MyWork` (approvals, recoveries, handoffs, commitments, reservations). | **Consolidate into Executive Cockpit** | Merge into Judgment-Only Inbox + Overview Cockpit so users do not juggle `/my-work`, `/inbox`, and `/operations`. |
| 20 | `src/app/network/page.tsx` (`NetworkPage`) | Operator-only list of federated peer companies & public keys. | **Consolidate into Executive Cockpit** | Merge federated counterparty keys into **Commitments & Counterparties** so bilateral partners are visible where contracts are signed. |
| 21 | `src/app/onboarding/page.tsx` (`OnboardingPage`) | Operator-only `CreateCompanyForm`. | **Retain** (Operator Scope) | Keep as instance-operator tenant provisioning route; update `ProvisioningEngine` to default to flat Company mode. |
| 22 | `src/app/people-access/page.tsx` (`PeopleAccessPage`) | `AccessConsole` for human/agent identities, scoped roles, keys, invitations, recovery, offboarding. | **Retain** (with **Refactor**) | Core **Authority & CapBAC** console; add visual CapBAC delegation tree, monotonic limit sliders, and $N=1$ recovery guardian setup. |
| 23 | `src/app/team/page.tsx` | Single-line re-export of `PeopleAccessPage`. | **Consolidate** | Redirect/deduplicate into `/people-access` (used only by dead `getCompanySections()` / `AISidebarPanel.tsx`). |
| 24 | `src/app/retention/page.tsx` (`RetentionPage`) | Restricted PII notes & signed GDPR redaction. | **Consolidate into Executive Cockpit** | Fold into **Security / Receipts & Retention** tab under Governance (`/security`). |
| 25 | `src/app/security/page.tsx` (`SecurityPage`) | Renders `AuditLedger`, 30-day `ApprovalReport`, and Merkle evidence export. | **Retain** | Core **Cryptographic Proof & Receipts** surface; embed offline verification status and redaction receipts. |
| 26 | `src/app/settings/page.tsx` (`SettingsPage`) | `ScopeSettings`, `AccountCredentialPanel`, `ThemeToggle`. | **Retain** | Keep for personal key rotation, company profile, and theme settings. |
| 27 | `src/app/api-keys/page.tsx` (`ApiKeysPage`) | Informational page linking to `/people-access`. | **Consolidate** | Fold API credential guidance into `/people-access` and `/settings`; remove standalone route from nav. |
| 28 | `src/app/sign-in/page.tsx` (`SignInPage`) | Access-key & single-use invitation redemption login. | **Retain** | Keep as authenticated entry point (extend optionally with WebAuthn passkey/hardware key binding for $N=1$ constitutional mode). |

*(Supporting shell files verified on disk: `src/app/layout.tsx`, `src/app/error.tsx`, `src/app/global-error.tsx`, `src/app/not-found.tsx`, `src/app/globals.css` — **Retain**.)*

---

#### B. Shell, Navigation, Cockpit & Context Surfaces (`src/components/`, `src/context/`, `src/middleware.ts`)

| Verified File / Symbol | Current Verified State & Tension | Disposition | Concrete Action |
| --- | --- | --- | --- |
| `src/components/ClientShell.tsx` (`AppShell`) | Wraps `Sidebar`, `Navbar`, `CommandPalette`, `CapBACAuthProvider`, `HierarchyProvider`, `NavigationLayoutProvider`, `RuntimeStreamProvider`. Does **not** render `ExecutiveCockpitBar`. | **Refactor / Add** | Mount `ExecutiveCockpitBar` directly below `Navbar` (or inside Cockpit header) for authorized company/scope viewers. |
| `src/components/Sidebar.tsx` & `src/components/navigation.tsx` | `Sidebar.tsx` renders `companyPages()` (20+ links across 5 sections including `/chats`, `/capabilities`, `/files`, `/knowledge`, `/optimization`, `/analytics`) + `AISidebarItems`; `getCompanySections()` in `navigation.tsx` is dead/unused; `normalizeChannelSlug`, `getWorkspaceSections`, `getProjectSections` power scoped rooms. | **Refactor / Consolidate** | Delete unused `getCompanySections()`; simplify `companyPages()` from 20+ SaaS links into role-adapted core surfaces (`Overview`, `Inbox`, `Company Knowledge`, `Commitments & Proofs`, `Applications`, `Development`, `Governance` + optional `Compartments` drawer when created). |
| `src/components/AISidebarPanel.tsx` (`AISidebarItems`) | Renders `"Ask Brain"` (`/chats`, pill `"Planned"`), `"Create Agent"` (pill `"Planned"`), `"Scheduled"` (pill `"Planned"`), `"Workflows"` (pill `"Beta"`), pointing to `/team`, `/capabilities`, `/optimization`, `/integrations`. | **Move Headless / Remove** | Remove SaaS `"Planned"`/`"Beta"` filler pills; replace with real active agents & MCP status inside Cockpit / `People & access`. |
| `src/components/cockpit/ExecutiveCockpitBar.tsx` | Built for live SSE status, $C_{\text{tot}} = C_{\text{avail}} + C_{\text{res}}$ badge, and ledger ticker—but **completely unmounted** anywhere in `src/app/`. | **Refactor / Add** | Wire into `ClientShell` / `OverviewPage`, add **Runway** and **Windowed Blast Radius ($B_{\text{fin}}$)** pills from `getExecutiveVitalSigns()`, and connect to governor-accessible SSE. |
| `src/context/RuntimeStreamContext.tsx` | Gates `fetchSnapshot()` & `connectStream()` on `operator === true` (`lines 140, 183`), blocking human company governors! | **Refactor / Add** | Un-gate for company principals holding `core:view` by hydrating from governor-accessible `/api/core/cockpit` + `/api/core/stream` (or lifting governor access on `/api/runtime/stream` with scope filtering). |
| `src/context/HierarchyContext.tsx`, `CapBACAuthContext.tsx`, `NavigationLayoutContext.tsx` | `HierarchyContext` opens `/api/core/stream` for `activity`/`presence`/`contention`; `CapBACAuthContext` resolves `/api/session`; `NavigationLayoutContext` manages sidebar collapse. | **Retain** | Keep; unify SSE stream management with `RuntimeStreamContext` so pages do not open duplicate `EventSource` connections. |
| `src/components/Navbar.tsx`, `ScopeSwitcher.tsx`, `CommandPalette.tsx`, `ContextualSidebarLayout.tsx` | Top bar, scope switcher (`Company > Workspace > Project`), `⌘K` palette (`companyPages` + scopes), secondary sidebar layout. | **Retain** (with **Refactor**) | Update `CommandPalette` to search Cockpit pillars, active compartments, and actions; keep `ScopeSwitcher` clean for flat companies (hide Workspace/Project dropdowns when none exist). |
| `src/components/console/HowEconaraWorks.tsx` | Unmounted onboarding guide that tells users `"01 Register resources -> 02 Create a workspace -> 03 Open a project room"`. | **Refactor / Add** | Update copy for **Flat-by-Default** operation (`01 Set Guardrails & Stock -> 02 Connect Agent / App -> 03 Govern via Inbox; optionally add compartments later`) and mount conditionally on fresh companies. |
| `src/components/console/FinancePanel.tsx` | Functional GL & Trial Balance UI calling `/api/finance` (`403` for non-operators), **unmounted** in any page. | **Consolidate into Executive Cockpit** | Integrate cash/AR/AP/runway summary into Cockpit *Reality* and move full Trial Balance/COA management under Cockpit *Financial Ledger* disclosure (accessible to `core:manage` / treasury role, not operator-only). |
| `src/components/console/{InboxAlerts,ResourceDecisionBrief,ResourceGovernance,ScopeCommitments,ScopeMetrics,AuditLedger,ScopeApps,ScopeFiles,MyWork,ScopeData,ScopeDelegations,ScopeSettings,ScopeCatchUp,TeamHandoffs,WorkflowPanel,Workplace,AccountCredentialPanel,CreateCompanyForm,CredentialSecret,FileVersionAppAction,ProjectDirectory}.tsx` + `app-platform-ui.tsx` | Core domain widgets. `app-platform-ui.tsx` uses binary `allowAgents` checkbox. | **Retain / Refactor** | Retain `InboxAlerts`, `ResourceDecisionBrief`, `ScopeCommitments`, `AuditLedger`, `ScopeApps`, `ScopeSettings`, `AccountCredentialPanel`, `CreateCompanyForm`, `CredentialSecret`; refactor `app-platform-ui.tsx` for 3-mode agent policy; consolidate `MyWork` + `ResourceGovernance(mode="review")` into unified Inbox. |
| `src/components/applications/ApplicationsWorkbench.tsx` | VS Code-style App Store + installed app tabs. | **Retain** | Keep as the 3rd-party Specialist & BYOC workbench; add BYOC module/MCP tool cards alongside publisher apps. |
| `src/components/project/ProjectMissionControl.tsx`, `ChannelSettingsChannel.tsx`, `multiplayer/{MultiplayerAvatarGroup,OccContentionBanner}.tsx` | Project room mission control, Discord-style channel config, live multiplayer avatars & OCC conflict banners. | **Retain** | Retain for multi-actor Project compartments; surface `OccContentionBanner` in Cockpit too when concurrent agents collide at Company scope. |
| `src/components/knowledge/{KnowledgeOverview,BusinessObjectsView,KnowledgeGraphExplorer,InstitutionalMemoryView,OntologyView}.tsx` & `src/components/files/{UnifiedFilesExplorer,FileDetailsPanel}.tsx` | Knowledge/Ontology views and CAS/Git file explorer. | **Retain / Refactor** | Keep **Company Knowledge** (`KnowledgeOverview`, `BusinessObjectsView`, `OntologyView`, `InstitutionalMemoryView`) customer-accessible under permissions so owners can inspect/fix shared business context; move low-level DB/embedding diagnostics headless; keep `UnifiedFilesExplorer` inside scoped rooms. |
| `src/middleware.ts` | Enforces cookie/bearer auth & CSRF origin check; blocks non-operators on non-`/api/core/*` (`403`, lines 38–43) and returns `503` on non-GET `/api/byoc/*` (lines 44–46). | **Refactor / Add** | Allow authorized company governors (checked via CapBAC/role inside handlers) onto `/api/finance`, `/api/runtime/vital-signs`, `/api/ingress/connectors` (read), `/api/files/*`, `/api/deployments`, `/api/presence/[actorId]`, and `/api/knowledge/*`; lift `503` on `/api/byoc` once Wasmtime/Firecracker isolated executor is wired. |

---

#### C. API Route Families under `src/app/api/`

| Verified Route Family | Current Auth / Behavior | Disposition | Concrete Convergence Action |
| --- | --- | --- | --- |
| `/api/core/*` (`access`, `apps`, `catch-up`, `commitments`, `delegations`, `files`, `handoffs`, `hierarchy`, `inbox`, `metrics`, `my-work`, `operations`, `operations/brief`, `resources`, `retention`, `signing-keys`, `stream`, `workflows`, `workplace`) | Accessible to company human & agent principals via `middleware.ts` + `authenticateRequest`. | **Retain** (with **Refactor**) | Keep as the **canonical tenant API boundary**. Add `/api/core/cockpit` (vital signs, financial runway, blast radius, connector health) and extend `/api/core/apps` with 3-mode agent policy + MCP tool dispatch. |
| `/api/apps`, `/api/apps/[id]`, `/api/apps/[id]/toggle` | Legacy `AppRegistry` endpoints (`runtimeService.apps`), operator-gated by `middleware.ts`. | **Move Headless / Deprecate** | Consolidate into `/api/core/apps` (`ScopedAppPlatform`); deprecate legacy global `AppRegistry` routes after migrating metadata as unverified drafts (`docs/app-platform/developer-contract.md`). |
| `/api/byoc`, `/api/byoc/[id]` | Operator-gated; non-GET/HEAD returns `503` (`"Code deployment requires an isolated executor"`). | **Refactor / Add** | Replace `node:vm` with Wasmtime/WASI 0.2 (or Firecracker) isolated executor, remove `503` gate, and unify BYOC capability deployment under `/api/core/apps` + capability registry. |
| `/api/runtime`, `/api/runtime/stream` | Operator-gated (`403` for company principals). Exposes `vital_signs`, `onboard_company`, `fund_resource`, `approve`/`reject`, `invoke`, global SSE. | **Move Headless / Refactor** | Keep host/operator admin actions (`onboard_company`, `tenants`) operator-only; expose scoped `vital_signs` and `RuntimeStream` events to authorized company governors via `/api/core/cockpit` and `/api/core/stream`. |
| `/api/finance` | Operator-gated (`403` for company principals); wraps `DoubleEntryFinancialEngine`. | **Refactor / Add** | Allow company principals holding `financial:*` or `core:manage` roles to read Trial Balance / Balance Sheet / P&L and post balanced entries under CapBAC + SoD. |
| `/api/audit` | Accessible to company admins & scope managers; exports signed workflow evidence & Merkle-backed `ScopedAuditEvidence` v2. | **Retain** | Keep as canonical offline-verifiable proof export endpoint. |
| `/api/ingress/webhook`, `/api/ingress/connectors` | `/api/ingress/webhook` is public (HMAC/Ed25519 verified); `/api/ingress/connectors` is operator-gated (`403`). | **Retain / Refactor** | Keep `/api/ingress/webhook` as Axiom 4 ingress; expose scoped connector health summary to company governors. |
| `/api/files/*`, `/api/deployments` | Authenticated via `authenticateFileRequest`, but **blocked with `403` for non-operators by `middleware.ts` lines 38–42!** | **Refactor / Add** | Fix `middleware.ts` allowlist (or route via `/api/core/files` & `/api/core/deployments`) so project members and agents are not blocked by the operator gate. |
| `/api/presence`, `/api/presence/[actorId]` | `/api/presence` is allowlisted in `middleware.ts`; `/api/presence/[actorId]` is **not** allowlisted (`403` for non-operators). | **Refactor / Add** | Match `/api/presence(/.*)?` in `middleware.ts` so non-operator actors can fetch/leave presence cleanly. |
| `/api/hierarchy/snapshot`, `/api/hierarchy/projects/[id]/channels` | Allowlisted in `middleware.ts` for company principals. | **Retain** | Keep for quota/channel management. |
| `/api/knowledge/memory`, `/api/knowledge/ontology` | Operator-gated (`403` for company principals). | **Refactor / Move Headless** | Allow company governors (`core:manage`) to curate ontology/memory via Cockpit; keep raw graph internals headless. |
| `/api/provisioning/signup`, `/api/provisioning/templates`, `/api/tenants`, `/api/tenants/[companyId]/{identity,profile}` | Operator-only host provisioning & tenant metadata routes. | **Retain** (Headless/Operator) | Keep operator-gated for multi-tenant host control; update `ProvisioningEngine` to make initial Workspace/Project optional (`flat: true` default). |
| `/api/session`, `/api/health` | Excluded from `middleware.ts` matcher (`sign-in`, session cookie/bearer rotation, writer-lock health). | **Retain** | Keep as authentication & liveness endpoints. |

---

#### D. Kernel, Substrate & Runtime Modules under `src/lib/`

| Module Group & Verified Files | Core Exported Symbols | Disposition | Concrete Convergence Action |
| --- | --- | --- | --- |
| **Kernel SDK & Contracts:** `src/lib/kernel/{types.ts,errors.ts,builder.ts,capability-sdk.ts,ontology-types.ts,runtime.ts,index.ts}` | `OperationContract`, `FiveWOneHWhich`, `defineCapability`, `defineAction`, `CompanyActionRuntime` | **Retain** | Canonical 5W1H+Which contract layer; add 3-mode agent policy & $N=1$ constitutional key-purpose types (`"constitutional"`). |
| **Core Runtime, World Model & OCC:** `src/lib/runtime-service.ts`, `src/lib/runtime/{action-runtime.ts,host-runtime.ts,world-model.ts,invariants.ts,state-footprint.ts,governance.ts,gateway.ts,ontology.ts,rehydration.ts,capability-registry.ts,events.ts}`, `src/lib/runtime/storage/*` | `EconaraRuntimeService`, `ManagedCompanyRuntime`, `EnterpriseHostRuntime`, `WorldModel`, `validateResourceConservation`, `CONSERVATION_EPSILON`, `StateFootprintTracker`, `checkFootprintDisjoint`, `assertFootprintDisjoint`, `GovernanceEngine`, `CompanyGateway`, `DynamicOntologyEngine`, `RehydrationEngine`, `FileWALStorageAdapter` | **Retain** (with **Refactor**) | Keep 100% headless. **Refactor:** (1) add `N=1` single-sovereign `"constitutional"` hardware-key + timelock path in `GovernanceEngine`; (2) enforce `MasuGate`-style budget+OCC serializability and close the sequential OCC gap in `ManagedCompanyRuntime.proceedWithExecution()` (`src/lib/runtime/action-runtime.ts:846–862, 1099–1101`, which deletes `inFlightFootprints` in `finally` without validating read-key versions via `footprintTracker.validateOCC()` against `worldModel.getStateVersion()`); (3) add feasible blast-radius calculation (`B_fin`) and `"reconciling"` workflow state. |
| **Crypto & Proofs:** `src/lib/crypto/{ledger.ts,hasher.ts,keys.ts,merkle.ts,ledger-key.ts,ledger-redactions.ts,index.ts}` | `CryptographicLedger`, `MerkleTree`, `hashCanonical`, `signPayload`, `verifySignature`, `validatePayloadRedactions` | **Retain** | Keep headless; expose offline proof verification badges and `eddsa-jcs-2022`-compatible export envelopes in Cockpit `/security`. |
| **Financial & Network / Commitments / Sagas:** `src/lib/financial/{double-entry-engine.ts,exchange-rate.ts,types.ts}`, `src/lib/contracts/{contract-commitment-engine.ts,types.ts}`, `src/lib/workflows/{workflow-engine.ts,types.ts}`, `src/lib/sagas/{coordinator.ts,log.ts,types.ts}`, `src/lib/network/{valueflows.ts,escrow.ts,boc.ts,mesh.ts,evidence.ts}` | `DoubleEntryFinancialEngine`, `ContractCommitmentEngine`, `WorkflowOrchestrationEngine`, `SagaCoordinator`, `ValueflowsManager`, `MultiPartyEscrow`, `BOCNetwork`, `FederatedNetwork`, `EvidenceVerifier` | **Retain** (with **Refactor**) | Keep headless; **Refactor:** (1) fix the `$` double-deduction hazard in `DoubleEntryFinancialEngine.syncWorldModelCapacity()` (`src/lib/financial/double-entry-engine.ts:318–354`) when an account has `linkedResourceId` and also settles via `ResourceOperations.commitReservation()`; (2) wire cash/runway into `getExecutiveVitalSigns()` and fix hardcoded `activeSagas: 0` (`vital-signs-engine.ts:523`); (3) update `ContractCommitmentEngine.evaluateSLA()` (`src/lib/contracts/contract-commitment-engine.ts:686–758`) to transition `contract.state = "breached"`, hold escrow, and emit Inbox SLA-breach alerts (`InboxDeadlines` currently escalates only `dueDate` misses); (4) fix `SagaCoordinator.executeSaga()` (`src/lib/sagas/coordinator.ts:162–173`) masking failed `compensate()` calls as `status: "compensated"` instead of `"compensation_failed"` / DLQ escalation. |
| **Identity, Authority, Provisioning & Profile:** `src/lib/identity/{identity-authority-engine.ts,role-graph.ts,capbac.ts,file-identity-storage-adapter.ts}`, `src/lib/api/{actor-session.ts,operator-session.ts,principal.ts}`, `src/lib/provisioning/{provisioning-engine.ts,templates.ts,types.ts}`, `src/lib/profile/{profile-engine.ts,types.ts}` | `IdentityAuthorityEngine`, `RoleGraph`, `CapBACAttenuator`, `ProvisioningEngine`, `INDUSTRY_BLUEPRINTS`, `CompanyProfileEngine`, `PLAN_CONFIGS` | **Retain** (with **Refactor**) | **Refactor:** (1) fix `CapBACAttenuator.verifyToken()` (`src/lib/identity/capbac.ts:178–184`) checking only 1-hop `parentTokenId` instead of full ancestor chain + epoch revocation, and fix `delegateToken()` (`lines 53–164`) copying `actionPattern` verbatim and skipping `stateFootprintScope` containment validation; (2) make `ProvisioningEngine.provisionTenant()` (`src/lib/provisioning/provisioning-engine.ts:220–234`) opt-in for initial Workspace & Project creation (`createDefaultWorkspace?: boolean`, default `false`). |
| **Hierarchy & Attenuation:** `src/lib/hierarchy/{hierarchy-engine.ts,quota-engine.ts,capbac-attenuation.ts,event-bus.ts,state-paths.ts,scope-links.ts,errors.ts,types.ts}` | `HierarchyEngine`, `HierarchyQuotaEngine`, `CapBACAttenuationEngine`, `ScopedHierarchyEventBus`, `buildStatePath` | **Retain** (with **Refactor**) | Keep headless; ensure `allocateQuota()` supports §2.5 Live Flat-to-Compartment Transition cleanly, and fix `CapBACAttenuationEngine.revokeRole()` (`src/lib/hierarchy/capbac-attenuation.ts:355–367`) which currently cascades only within the same `actorId` across `workspace -> project`, not across downstream delegated actors. |
| **Ingress, BYOC, Apps & Analytics:** `src/lib/ingress/*`, `src/lib/byoc/*`, `src/lib/apps/*`, `src/lib/analytics/*`, `src/lib/compliance/*`, `src/lib/notifications/*`, `src/lib/knowledge/*`, `src/lib/core/*`, `src/lib/files/*`, `src/lib/multiplayer/*` | `IngressEngine`, `BYOCRegistry`, `ScopedAppPlatform`, `AppRegistry`, `AnalyticsMetricsEngine`, `AuditComplianceSubstrate`, `NotificationSubstrate`, `ResourceOperations`, `ResourceWorkflow`, `listCoreInboxAlerts`, `InboxDeadlines`, `RestrictedAuditRetention`, `UnifiedFileService`, `EnterpriseGraphLinker`, `PresenceRegistry`, `OCCAlertEngine` | **Refactor / Converge** | (1) Upgrade `BYOCRegistry` + `sandbox.ts` from `node:vm` to Wasmtime/WASI 0.2; (2) Upgrade `ScopedAppPlatform` from `allowAgents: boolean` + `files.version.describe` to 3-mode agent policy + full action catalog + MCP adapter; (3) Retire duplicate `AppRegistry` (`src/lib/apps/app-registry.ts`); (4) Wire `AnalyticsMetricsEngine.getExecutiveVitalSigns()` into Cockpit SSE. |

---

### 4.2 Three-Environment Target IA & Kernel-First Roadmap

#### Target Customer-Facing Information Architecture (3 Environments · Role-Adapted)

Rather than forcing founders to wade through SDK/infrastructure plumbing—or forcing engineers, finance operators, and executives into one identical layout—Econara organizes navigation around **three switchable environments** built atop the same canonical Company Model:

1. **Company Environment (`Company` — Operate, Direct, Govern & Improve):**
   - **Home Cockpit (`/overview`):** Role-adapted company overview displaying **Cash Liquidity, Runway, Commitments, Active Objectives, and Pending Decisions** first, backed by `ExecutiveCockpitBar` (SSE health, conservation badge $\Delta < 10^{-9}$, feasible blast radius $B_{\text{fin}}$, checkpoint hash) and flat-by-default Day-1 actions.
   - **Inbox (`/inbox`):** Unified Judgment-Only decision stream (`approval`, `recovery`, `commitment_breach`, `metric_anomaly`, `authority/egress`, plus extensible domain escalations) with `ResourceDecisionBrief`, digest-bound confirmation, and `N=1` WebAuthn binding.
   - **Company Knowledge (`/knowledge`):** Customer-accessible studio (`BusinessObjectsView`, `OntologyView` showing L1/L2/L3 schemas, `InstitutionalMemoryView` provenance states, and `ScopeFiles` sources), keeping vector/embedding diagnostics headless.
   - **Operations (`/operations` & `/commitments`):** Dedicated operational investigation & execution monitor for high-volume runtimes (live reservation holds, workflows, SLAs, bilateral Valueflows commitments, escrow collateral, and failure reconciliation—strictly telemetry/automation-driven rather than manual clerical ticket queues).
   - **Objectives & Evaluation *(New)*:** Tracks company KPIs, discovered opportunities, 3-tier evaluations (dry run, predictive model simulation, controlled experiments), and attributed outcomes.
   - **Governance & Optional Compartments (`/people-access`, `/security`, `/settings`, optional `/workspaces`):** Qualified SoD policies, attenuated CapBAC graphs, offline Merkle/checkpoint receipts, redactions, and progressive `Workspaces`/`Projects` shown when carved out via §2.5.
2. **Applications Environment (`Apps` — `/applications`):**
   - Discover, install, pin, update, and remove third-party specialists, domain UIs, and MCP tools under the 3-mode agent policy (`Read only` / `Prepare for review` / `Act within limits`) and field-level egress grants.
3. **Builder Environment (`Builder` — Proprietary Company Code & SDK):**
   - Isolated workspace for company developers: Git/repo bindings, Level-2 Semantic Package dependencies, Level-3 ontology/trait extensions, BYOC heuristics (`Wasmtime`/`Firecracker`), custom intelligence models, deployment telemetry, and commercial customer-facing products—kept out of non-technical founders' daily nav.

#### Kernel-First & Ecosystem-Proving Verification Roadmap

Implementation proceeds in **seven strict, verification-gated phases** (maintaining minimal UI harnesses from Phase 1 onward so features stay observable and usable early):

| Phase | Scope & Concrete Engineering Changes | Verification Gate |
| --- | --- | --- |
| **Phase 1: Harden Existing Kernel & Execution Isolation *(Verified Bugs First)*** | 1. Fix multi-hop `parentTokenId*` lineage & `actionPattern`/`stateFootprintScope` narrowing in `src/lib/identity/capbac.ts` & `src/lib/hierarchy/capbac-attenuation.ts`; keep over-limit approvals as distinct human-authorized grants.<br>2. Enforce sequential OCC read-version validation (`footprintTracker.validateOCC()`) and runtime $(R_T, W_T)$ boundary checks in `ManagedCompanyRuntime` (`src/lib/runtime/action-runtime.ts`).<br>3. Fix `SagaCoordinator` compensation failure masking (`src/lib/sagas/coordinator.ts`), replace `syncWorldModelCapacity()` mutation flags with a **single authoritative settlement event** (`src/lib/financial/double-entry-engine.ts`), and wire `evaluateSLA()` breach/escrow transitions (`src/lib/contracts/contract-commitment-engine.ts`).<br>4. Add cumulative windowed budgets (`WindowLimit`), feasible polytope $B_{\text{fin}}(t)$, policy revocation precedence, orthogonal provenance properties, `reversibilityClass`, and replace `node:vm` with Wasmtime/Firecracker + egress/secrets/quotas.<br>5. Un-gate `RuntimeStreamContext.tsx` + `src/middleware.ts` minimally and fix `activeSagas` in `vital-signs-engine.ts`. | Concurrent & sequential tests prove zero double-accounting, zero CapBAC privilege expansion, runtime footprint isolation, and failed compensations escalating cleanly. |
| **Phase 2: Published SDK & 3-Level Semantic Extension Contracts** | 1. Ship L1 native core + **L2 versioned semantic packages & interfaces** + L3 company extensions in `src/lib/knowledge/ontology-registry.ts` and SDK (`src/lib/kernel/`), supporting identity resolution, authoritative field ownership, declared dependencies, and `analyzeSchemaImpact()`. | Two independent packages extend shared core objects and depend on an L2 package cleanly with zero conflicting schemas. |
| **Phase 3: Independent Ecosystem Litmus Test *(10-Point Validation)*** | Build **3 independently structured third-party apps** (Commercial, Fulfillment, Financial) + **1 proprietary Company Pricing extension** strictly via the published SDK & L2 Semantic Packages (**zero kernel edits**) using durable outboxes across multi-step commercial lifecycles. | Passes all **10 ecosystem checks**: independent install, semantic interop, cross-app execution, AI MCP discovery, permission containment, proprietary extension, **live app swap without data loss**, **clean app removal preserving history**, idempotent failure recovery, and measurable optimization. |
| **Phase 4: Native Objectives, 3-Tier Evaluation & Intelligence Cycle** | Build native **Objectives**, **3-tier Evaluation** (Deterministic Dry Run, Predictive Model Simulation, Controlled Experiments), attribution, and `N=1` WebAuthn challenge-bound confirmation. | An agent simulates, evaluates, executes bounded improvements, and measures causal/attributed KPI impact against a live Objective. |
| **Phase 5: Deep Proprietary Product & Code Hosting (`Builder`)** | Full repository workflows, ordinary company software (beyond ontology-only tools), custom ML/intelligence pipelines, and customer-facing commercial product hosting inside `Builder`. | Company engineering teams ship proprietary products and domain logic alongside 3rd-party apps over one shared substrate. |
| **Phase 6: Finalize 3-Environment Role-Adapted Customer Experience** | Ship the finalized `Company` \| `Apps` \| `Builder` navigation, flat-by-default onboarding (`createDefaultWorkspace = false`), `ExecutiveCockpitBar` + `Operations` monitor + `Company Knowledge` studio, and retire `/chats` stub, `/analytics` & `/optimization` misnomers, and `"Planned"` pills. | Both solo founders and multi-division operators/developers operate smoothly with zero clerical SaaS bloat. |
| **Phase 7: Inter-Company Commercial Mesh (`Part B`)** | Connect independent Econara companies over mutual Ed25519 bilateral commitments, escrow proofs, L2 shared trade packages, and RFC 9162 witness checkpoints. | Two sovereign companies execute bilateral commercial commitments and verify fulfillment proofs offline without trusting central intermediaries. |

---

## Section 5: Verified Reference Index

All citations below were verified via live primary retrieval or direct repository inspection:

### 5.1 Academic Papers & Preprints (arXiv & Peer-Reviewed Journals)
1. **Coase, R. H.** (1937). *The Nature of the Firm*. *Economica*, 4(16), 386–405. `https://doi.org/10.1111/j.1468-0335.1937.tb00002.x`
2. **Williamson, O. E.** (1975). *Markets and Hierarchies: Analysis and Antitrust Implications*. Free Press. `https://books.google.com/books?id=RmtaAAAAYAAJ`
3. **Williamson, O. E.** (1985). *The Economic Institutions of Capitalism*. Free Press. `https://archive.org/details/economicinstitur00will`
4. **Grossman, S. J., & Hart, O. D.** (1986). *The Costs and Benefits of Ownership: A Theory of Vertical and Lateral Integration*. *Journal of Political Economy*, 94(4), 691–719. `https://doi.org/10.1086/261404`
5. **Hart, O., & Moore, J.** (1990). *Property Rights and the Nature of the Firm*. *Journal of Political Economy*, 98(6), 1119–1158. `https://doi.org/10.1086/261729`
6. **McCarthy, W. E.** (1982). *The REA Accounting Model: A Generalized Framework for Accounting Systems in a Shared Data Environment*. *The Accounting Review*, 57(3), 554–578 (standardized as ISO/IEC 15944-4). `https://doi.org/10.2308/TAR-4487748` · `https://www.iso.org/standard/60117.html`
7. **Pacioli, L.** (1494). *Summa de arithmetica, geometria, proportioni et proportionalita*. `https://library.si.edu/digital-library/book/summadearithmeti00paci`
8. **Dennis, J. B., & Van Horn, E. C.** (1966). *Programming Semantics for Multiprogrammed Computations*. *Communications of the ACM*, 9(3), 143–155. `https://doi.org/10.1145/357980.357993`
9. **Miller, M. S.** (2006). *Robust Composition: Towards a Unified Approach to Access Control and Concurrency Control*. Ph.D. Dissertation, Johns Hopkins University. `https://erights.org/talks/thesis/markm-thesis.pdf`
10. **Kung, H. T., & Robinson, J. T.** (1981). *On Optimistic Methods for Concurrency Control*. *ACM Transactions on Database Systems (TODS)*, 6(2), 213–226. `https://doi.org/10.1145/319566.319567`
11. **Bernstein, P. A., & Goodman, N.** (1981). *Concurrency Control in Distributed Database Systems*. *ACM Computing Surveys*, 13(2), 185–221. `https://doi.org/10.1145/356842.356846`
12. **Garcia-Molina, H., & Salem, K.** (1987). *Sagas*. *ACM SIGMOD*, 249–259. `https://doi.org/10.1145/38713.38742`
13. **Thomson, A., Diamond, T., Weng, S.-C., Ren, K., Shao, P., & Abadi, D. J.** (2012). *Calvin: Fast Distributed Transactions for Partitioned Database Systems*. *ACM SIGMOD*. `https://doi.org/10.1145/2213836.2213838`
14. **Birgisson, A., Politz, J. G., Erlingsson, Ú., Taly, A., Vrable, M., & Lentczner, M.** (2014). *Macaroons: Cookies with Contextual Caveats for Decentralized Authorization in the Cloud*. *NDSS 2014*. `https://www.ndss-symposium.org/wp-content/uploads/2017/09/Macaroons_Cookies_with_Contextual_Caveats_for_Decentralized_Authorization_in_the_Cloud.pdf`
15. **Agache, A., et al.** (2020). *Firecracker: Lightweight Virtualization for Serverless Applications*. *USENIX NSDI 2020*. `https://www.usenix.org/conference/nsdi20/presentation/agache`
16. **Zhang, H., Cardoza, A., Chen, P. B., Angel, S., & Liu, V.** (2020). *Fault-tolerant and Transactional Stateful Serverless Workflows*. `arXiv:2010.06706`. `https://arxiv.org/abs/2010.06706`
17. **Patil, S. G., Zhang, T., Wang, X., & Gonzalez, J. E.** (2023). *Gorilla: Large Language Model Connected with Massive APIs*. `arXiv:2305.15334`. `https://arxiv.org/abs/2305.15334`
18. **Phelps, S., & Ranson, R.** (2023). *Of Models and Tin Men: A Behavioural Economics Study of Principal-Agent Problems in AI Alignment using Large-Language Models*. `arXiv:2307.11137`. `https://arxiv.org/abs/2307.11137`
19. **Renz, P., Cutajar, K., Twomey, N., Cheung, G. K. C., & Xie, H.** (2023). *Low-count Time Series Anomaly Detection*. `arXiv:2308.12925`. `https://arxiv.org/abs/2308.12925`
20. **Ivanov, D., Dütting, P., Talgam-Cohen, I., Wang, T., & Parkes, D. C.** (2024). *Principal-Agent Reinforcement Learning: Orchestrating AI Agents with Contracts*. `arXiv:2407.18074`. `https://arxiv.org/abs/2407.18074`
21. **Kolt, N.** (2025). *Governing AI Agents*. `arXiv:2501.07913`. `https://arxiv.org/abs/2501.07913`
22. **Bondarenko, A., et al.** (2025). *Demonstrating Specification Gaming in Reasoning Models*. `arXiv:2502.13295`. `https://arxiv.org/abs/2502.13295`
23. **Baker, B., et al.** (2025). *Monitoring Reasoning Models for Misbehavior and the Risks of Promoting Obfuscation*. `arXiv:2503.11926`. `https://arxiv.org/abs/2503.11926`
24. **Chang, E. Y., & Geng, L.** (2025). *SagaLLM: Context Management, Validation, and Transaction Guarantees for Multi-Agent LLM Planning*. `arXiv:2503.11951`. `https://arxiv.org/abs/2503.11951`
25. **Li, Y., Naito, A., & Shirado, H.** (2025). *Systematic Failures in Collective Reasoning under Distributed Information in Multi-Agent LLMs (HiddenBench)*. `arXiv:2505.11556`. `https://arxiv.org/abs/2505.11556`
26. **Pervez, H., Gaurav, S., Heikkonen, J., & Chaudhary, J.** (2025). *Governance-as-a-Service: A Multi-Agent Framework for AI System Compliance and Policy Enforcement*. `arXiv:2508.18765`. `https://arxiv.org/abs/2508.18765`
27. **Bühler, C., Biagiola, M., Di Grazia, L., & Salvaneschi, G.** (2025). *AgentBound*. `arXiv:2510.21236`. `https://arxiv.org/abs/2510.21236`
28. **Sharma, R. K., & Grossman, D.** (2026). *AC4A: Access Control for Agents*. `arXiv:2603.20933`. `https://arxiv.org/abs/2603.20933`
29. **Acharya, N., & Gupta, G. K.** (2026). *A Formal Security Framework for MCP-Based AI Agents: Threat Taxonomy, Verification Models, and Defense Mechanisms*. `arXiv:2604.05969`. `https://arxiv.org/abs/2604.05969`
30. **Helff, L., et al.** (2026). *LLMs Gaming Verifiers: RLVR can Lead to Reward Hacking*. `arXiv:2604.15149`. `https://arxiv.org/abs/2604.15149`
31. **Nishimura-Gasparian, K., et al.** (2026). *Towards Understanding Specification Gaming in Reasoning Models*. `arXiv:2605.02269`. `https://arxiv.org/abs/2605.02269`
32. **Ramaswamy, S.** (2026). *Intelligence as Managed Autonomy: Failure, Escalation, and Governance for Agentic AI Systems*. `arXiv:2605.27628`. `https://arxiv.org/abs/2605.27628`
33. **Chen, S.** (2026). *Governance Decay: How Context Compaction Silently Erases Safety Constraints in Long-Horizon LLM Agents*. `arXiv:2606.22528`. `https://arxiv.org/abs/2606.22528`
34. **Kaul, A., Lan, Q., & Gupta, P.** (2026). *Behavioral Governance for Autonomous AI Agents: The AgentBound Framework*. `arXiv:2606.30970`. `https://arxiv.org/abs/2606.30970`
35. **Zheng, H., Dong, Q., Depena, R. K., Bhatia, J. D., Xiao, F., & Xu, P.** (2026). *Separating Capability from Permission: A Governance Framework for Agentic AI Autonomy Levels*. `arXiv:2607.23438`. `https://arxiv.org/abs/2607.23438`
36. **Peng, Y., & Wu, X.** (2026). *Stateful Governance for Concurrent Agentic Systems (MasuGate)*. `arXiv:2608.02764`. `https://arxiv.org/abs/2608.02764`
37. **Sun, Z., Wang, X., & Li, G.** (2026). *Agentic Transaction: Towards ACID-Compliant Agent Systems*. `arXiv:2608.13900`. `https://arxiv.org/abs/2608.13900` (also cited in `GEMINI.md` and Econara's runtime modules).
38. **Veski, R. M., Guerraoui, R., & Froelicher, D.** (2026). *CAPMAS: Capability-Based Delegation of Privileges in Multi-Agent Systems*. `arXiv:2609.06500`. `https://arxiv.org/abs/2609.06500`
39. **Syed, F. J., Ahmed, R., Al Bataineh, A., & Adhikari, A.** (2026). *Trustworthy Agentic AI: Failure Modes, Mitigation Strategies, and a Lifecycle Framework for Autonomous LLM Systems*. `arXiv:2609.22712`. `https://arxiv.org/abs/2609.22712`
40. **Baum, K., Kiener, M., Langer, M., & Laux, J.** (2026). *Anticipatory Human Oversight of Agentic AI: A Philosophical Account*. `arXiv:2609.24242`. `https://arxiv.org/abs/2609.24242`
41. **Mraz, O., Şerban, R., Psarakis, K., Kulahcioglu Ozkan, B., & Katsifodimos, A.** (2026). *Tracking State Footprints: How Agents Can Transact*. `arXiv:2610.03140`. `https://arxiv.org/abs/2610.03140` (also cited in `GEMINI.md` and `src/lib/runtime/state-footprint.ts`).

### 5.2 Standards, Protocols & Production Systems
42. **RFC 8032 — Edwards-Curve Digital Signature Algorithm (EdDSA)** (Josefsson & Liusvaara, 2017). `https://www.rfc-editor.org/rfc/rfc8032`
43. **RFC 8252 — OAuth 2.0 for Native Apps** (Denniss & Bradley, 2017). `https://www.rfc-editor.org/rfc/rfc8252.html`
44. **RFC 8785 — JSON Canonicalization Scheme (JCS)** (Rundgren, 2020). `https://www.rfc-editor.org/rfc/rfc8785`
45. **RFC 9162 — Certificate Transparency Version 2.0** (Stradling et al., 2021, obsoletes RFC 6962). `https://www.rfc-editor.org/rfc/rfc9162`
46. **RFC 9700 — Best Current Practice for OAuth 2.0 Security** (Lodderstedt et al., 2025). `https://www.rfc-editor.org/rfc/rfc9700.html`
47. **W3C Verifiable Credentials Data Model v2.0 & Data Integrity EdDSA Cryptosuites v1.0 (`eddsa-jcs-2022`)** (W3C Recommendation, May 2025). `https://www.w3.org/TR/vc-data-model-2.0/` · `https://www.w3.org/TR/vc-di-eddsa/`
48. **Valueflows Specification** (Foster, Haugen, & Pavlik). `https://valueflo.ws/`
49. **UCAN (User Controlled Authorization Network)**. `https://ucan.xyz/` · `https://github.com/ucan-wg/spec`
50. **Eclipse Biscuit Authorization Token**. `https://www.biscuitsec.org/` · `https://doc.biscuitsec.org/`
51. **W3C ZCAP-LD (Authorization Capabilities for Linked Data)**. `https://w3c-ccg.github.io/zcap-ld/`
52. **Model Context Protocol (MCP) Tools, Resources & Authorization Specifications** (2025-11-25). `https://modelcontextprotocol.io/specification/2025-11-25/server/tools` · `https://modelcontextprotocol.io/specification/2025-11-25/server/resources` · `https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization`
53. **Bytecode Alliance WebAssembly Component Model (WIT / WASI 0.2) & Wasmtime**. `https://component-model.bytecodealliance.org/` · `https://wasmtime.dev/`
54. **Cloudflare Workers / `workerd` V8 Isolates**. `https://developers.cloudflare.com/workers/reference/how-workers-works/`
55. **Standard Webhooks Specification**. `https://www.standardwebhooks.com/`
56. **TLSNotary Protocol**. `https://tlsnotary.org/`
57. **TigerBeetle** (Double-entry storage-engine conservation) & **Google Trillian / Sigstore Rekor**. `https://tigerbeetle.com/` · `https://docs.sigstore.dev/`
