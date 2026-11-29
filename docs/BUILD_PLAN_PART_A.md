# Econara Part A Substrates Build Plan (Steps 7–13)
## Master Architectural Blueprint & Implementation Specification

**Document Version**: 1.0.0  
**Author**: Econara Architecture Working Group  
**Status**: Authoritative Master Plan  
**Target Repository**: `/Users/nikhil/Desktop/Econara`  
**Governing Standard**: `GEMINI.md` Operating Thesis & Guardrails  

---

The Part A console ships the company, workspace, and project hierarchy, scoped resources and authority, commitments, and audit evidence. Step 7 documents a financial capability pack that can be used by accounting or FX apps.

## 1. Executive Summary & Core Architectural Thesis

### 1.1 The Foundational Question & Universal Backbone Identity
Every architectural design, interface contract, and execution primitive in this master plan answers one foundational question:
> *"If AI existed first and traditional business software had never been invented, how would a company (big or small) be constructed?"*

Econara rejects the paradigms of legacy enterprise software: siloed relational databases, clerical ticketing queues, batch end-of-month reconciliations, and fragile Zapier/ETL glue. Econara is **NOT** a vertical SaaS application, CRM, or ERP. It is the **Universal Enterprise Operating Kernel / Backbone** (analogous to what TCP/IP did for networking or POSIX/Linux did for operating systems). Every business operation—across maritime shipping, renewable energy, AI compute clusters, discrete manufacturing, or autonomous treasury—flows through this substrate.

Third-party developers construct domain-specific autonomous systems (e.g., an autonomous freight dispatcher, an AI revenue engine, an automated treasury manager) as services running on top of Econara. These systems register 5W1H+Which capabilities, operate under Capability-Based Access Control (CapBAC) permissions, and share the **exact same World Model, State Footprint Optimistic Concurrency Control (OCC) engine, and Cryptographic Ledger**. Siloed databases and synchronization lag are permanently eliminated: when an autonomous sales capability books a deal, resource reservations and double-entry general ledger postings occur atomically.

### 1.2 The Three Universal Mathematical Primitives
To support any industry without domain bloat, Econara abstracts all enterprise reality into three universal mathematical primitives:
1. **Universal Resources (Stock & Capacity Engine)**:
   Any fungible or non-fungible unit—currency (`USD`, `EUR`), physical cargo (`TEU`, `kg`), compute (`H100_HR`, `vCPU`), energy (`MWh`, fuel liters), or shift capacity—governed strictly by invariant conservation laws:
   $$\left| C_{\text{tot}} - (C_{\text{avail}} + C_{\text{res}}) \right| \le 10^{-9}$$
2. **Universal Capabilities (5W1H+Which Action Protocol)**:
   Every enterprise operation is formally standardized as:
   - **Who**: Actor, role, and cryptographically signed CapBAC authority token.
   - **What**: Strongly typed Zod schema and capability definition.
   - **When**: Temporal execution window, deadlines, and timeouts.
   - **Where**: Multi-tenancy namespace boundary and corporate domain.
   - **Why**: Audit justification, business intent, and governing contract reference.
   - **How**: 10-state finite state machine (FSM) execution protocol.
   - **Which**: Exact state footprint read/write set ($R_T, W_T$) under OCC (`arXiv:2610.03140`).
3. **Cryptographic Proofs & Commitments (Verifiable Ground Truth)**:
   RFC 8785 Canonical JSON, RFC 8032 pure Ed25519 asymmetric signatures, binary SHA-256 Merkle trees, and hash-chained append-only ledger blocks ($H_n = \text{SHA256}(H_{n-1} + \text{seq} + \text{ts} + \text{type} + \text{payloadHash})$). Bilateral fulfillment and state transitions are provable offline without vendor lock-in.

### 1.3 The Palantir Principle: Dynamic Ontology & BYOC
To serve any enterprise dynamically:
- **Dynamic World Model Ontology**: The kernel never hardcodes industry schemas (e.g., hospital beds vs. container berths vs. GPU clusters). Enterprises dynamically register custom units, resources, and invariant predicates.
- **Bring Your Own Code / Logic (BYOC)**: Customers and third-party developers author proprietary business logic, tax formulas, dispatch heuristics, or SLA terms in code. The developer provides the **Domain Logic**; Econara provides the **State Footprint OCC (`arXiv:2610.03140`), Invariant Conservation Laws, CapBAC Security Bounds, and Cryptographic Ledger Ground Truth**.

### 1.4 Human Operator Experience: The Executive Cockpit
- **Zero Clerical Burden**: The kernel never exposes legacy forms, manual data entry screens, or clerical queues.
- **Strict Customer-Only UI Surface**: Substrates remain 100% headless. Internal mechanics, daemon workflows, low-level storage logs, and state footprint OCC traces do NOT expose UI.
- **Governors, Not Data-Entry Clerks**: Autonomous agents execute operations. Human executives operate as the Board / Executive Cockpit:
  1. Monitoring real-time resource vital signs and capacity health (`ExecutiveCockpitBar.tsx`).
  2. Adjudicating high-stakes governance thresholds ($M$-of-$N$ multi-signature approval).
  3. Inspecting cryptographic compliance receipts and ledger integrity proofs.

---

## 2. Substrate Specifications & Interface Contracts (Steps 7–13)

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        ECONARA KERNEL ARCHITECTURE (STEPS 7–13)                        │
└────────────────────────────────────────────────────────────────────────────────────────┘
                                     │
         ┌───────────────────────────┼───────────────────────────┐
         ▼                           ▼                           ▼
┌──────────────────┐       ┌──────────────────┐        ┌──────────────────┐
│     STEP 8       │       │      STEP 9      │        │     STEP 10      │
│   IDENTITY &     │──────▶│    CONTRACT &    │◀───────│     WORKFLOW     │
│   AUTHORITY      │       │    COMMITMENT    │        │  ORCHESTRATION   │
│  (CapBAC/Ed25519)│       │  (FSM / Escrow)  │        │ (DAG / Sagas)    │
└──────────────────┘       └──────────────────┘        └──────────────────┘
         │                           │                           │
         │                           ▼                           │
         │                 ┌──────────────────┐                  │
         └────────────────▶│      STEP 7      │◀─────────────────┘
                           │   DOUBLE-ENTRY   │
                           │    FINANCIAL     │
                           │   (COA / Ledger) │
                           └──────────────────┘
                                     │
         ┌───────────────────────────┴───────────────────────────┐
         ▼                                                       ▼
┌──────────────────┐                                   ┌──────────────────┐
│     STEP 11      │                                   │     STEP 12      │
│  NOTIFICATION &  │◀──────────────────────────────────│     AUDIT &      │
│    ESCALATION    │                                   │   COMPLIANCE     │
│ (Role Predicate) │                                   │ (Merkle Reports) │
└──────────────────┘                                   └──────────────────┘
         │                                                       │
         └───────────────────────────┬───────────────────────────┘
                                     ▼
                           ┌──────────────────┐
                           │     STEP 13      │
                           │   ANALYTICS &    │
                           │     METRICS      │
                           │(Executive Vitals)│
                           └──────────────────┘
                                     │
                                     ▼
         ┌─────────────────────────────────────────────────────────┐
         │               CORE KERNEL SUBSTRATE (STEPS 1–6)         │
         │  WorldModel │ State Footprint OCC │ CryptographicLedger │
         │  Binary WAL │ RuntimeEventBus SSE │ Telemetry Ingress   │
         └─────────────────────────────────────────────────────────┘
```

---

### 2.1 Step 7: Double-Entry Financial Substrate

#### 2.1.1 Architectural Blueprint & Conservation Invariant
In legacy software, financial accounting is isolated in closed relational tables, requiring complex month-end reconciliations and batch ETLs. In Econara, double-entry financial accounting is **the direct expression of physical conservation laws**:
$$\sum_{i} \text{Debit}_i = \sum_{j} \text{Credit}_j \quad \text{within } \epsilon = 10^{-9}$$
Every financial transaction is modeled as a balanced journal entry committed to the append-only cryptographic ledger. 
- **Cash and Bank Accounts** map directly to `Resource` capacities in `WorldModel` (`type: "currency"`), linking operational capacity to general ledger balances.
- **Dynamic Chart of Accounts (COA)**: Implements the Palantir Principle via `DynamicOntologyEngine`. Accounts are nodes in an acyclic hierarchy (Asset, Liability, Equity, Revenue, Expense) with arbitrary custom dimensions (cost center, voyage ID, cluster ID).
- **Accounts Receivable (AR) & Accounts Payable (AP)**: Bounded directly to reciprocal commitments from Step 9 and counterparty evidence, tracking aging dynamically without batch closing.
- **Continuous Financial Reporting**: Trial Balance, Balance Sheet ($\text{Assets} = \text{Liabilities} + \text{Equity}$), and Profit & Loss (P&L) statements are computed on-demand for any arbitrary historical timestamp by replaying ledger state footprints without batch batch closing jobs.
- **Integer Micro-Unit Storage & Zero Drift Hardening**: While external public interfaces and reports accept standard `number` representations validated against conservation threshold $\epsilon = 10^{-9}$, internal ledger storage and accumulator engines represent balances and journal entries using integer micro-units (e.g., BigInt micro-cents or integer micro-units with fixed base $10^6$). This mathematical design eliminates cumulative IEEE 754 precision drift across millions of transactions while maintaining strict compatibility with numerical contracts.

#### 2.1.2 TypeScript Interfaces & Data Contracts

```typescript
// src/lib/financial/types.ts

export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type NormalBalance = "debit" | "credit";
export type AccountStatus = "active" | "archived" | "locked";
export type EntryDirection = "debit" | "credit";

/**
 * Dynamic Chart of Accounts Node (The Palantir Dynamic Ontology Principle)
 */
export interface AccountDefinition {
  id: string;                         // Unique account identifier (e.g. "acc_1110_cash_usd")
  tenantId: string;                   // Multi-tenancy namespace boundary
  code: string;                       // Hierarchical human-readable code (e.g. "1110.01")
  name: string;                       // e.g. "Operating Checking Account (JPMorgan Chase)"
  type: AccountType;
  normalBalance: NormalBalance;       // asset/expense = debit; liability/equity/revenue = credit
  parentId?: string;                  // Parent node in account hierarchy for rollups
  currency: string;                   // Default currency ISO 4217 (e.g. "USD", "EUR")
  isReconciled: boolean;              // Continuously verified against WorldModel resource capacity
  status: AccountStatus;
  metadata?: Record<string, unknown>; // Domain dimensions (cost center, division, counterpartyId)
  createdAt: string;
  updatedAt: string;
}

/**
 * Individual balanced posting line within a journal entry
 */
export interface JournalLine {
  id: string;
  accountId: string;
  direction: EntryDirection;
  amount: number;                     // External API: standard number. Internally stored as integer micro-units (BigInt / 1e-6) to guarantee zero IEEE 754 drift
  currency: string;
  functionalAmount: number;           // Amount normalized to company functional currency (internal integer micro-units)
  exchangeRate: number;               // Multiplier: amount * exchangeRate = functionalAmount
  counterpartyId?: string;            // For AR / AP sub-ledger tracking
  commitmentId?: string;              // Linked Valueflows/Contract commitment ID
  metadata?: Record<string, unknown>; // Tagging: department, project, invoiceRef
}

/**
 * Immutable Journal Entry committed to ledger
 */
export interface JournalEntry {
  id: string;
  tenantId: string;
  sequence: number;                   // Monotonically increasing sequence within ledger
  timestamp: string;
  description: string;
  lines: JournalLine[];
  reversesEntryId?: string;           // If this is a compensating reversal entry
  isReversed: boolean;
  postedByActorId: string;
  ledgerBlockHash?: string;           // Cryptographic linkage to append-only ledger block
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
}

/**
 * Pluggable Multi-Currency Conversion Interface
 */
export interface ExchangeRateQuote {
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  timestamp: string;
  source: string;                     // e.g. "ecb", "chainlink", "treasury_pegged"
  proofSignature?: string;
}

export interface IExchangeRateProvider {
  getRate(fromCurrency: string, toCurrency: string, timestamp?: string): Promise<ExchangeRateQuote>;
  convert(amount: number, fromCurrency: string, toCurrency: string, timestamp?: string): Promise<{
    convertedAmount: number;
    quote: ExchangeRateQuote;
  }>;
}

/**
 * Financial Reporting Structures
 */
export interface AccountBalanceSummary {
  accountId: string;
  accountCode: string;
  accountName: string;
  type: AccountType;
  currency: string;
  totalDebits: number;
  totalCredits: number;
  netBalance: number;                 // Evaluated according to normal balance convention
}

export interface TrialBalanceReport {
  tenantId: string;
  asOfTimestamp: string;
  accounts: AccountBalanceSummary[];
  totalDebits: number;
  totalCredits: number;
  isBalanced: boolean;                // Math.abs(totalDebits - totalCredits) < 1e-9
  discrepancy: number;
}

export interface BalanceSheetReport {
  tenantId: string;
  asOfTimestamp: string;
  assets: { accounts: AccountBalanceSummary[]; total: number };
  liabilities: { accounts: AccountBalanceSummary[]; total: number };
  equity: { accounts: AccountBalanceSummary[]; retainedEarnings: number; total: number };
  isBalanced: boolean;                // Assets == Liabilities + Equity within 1e-9
}

export interface ProfitAndLossReport {
  tenantId: string;
  periodStart: string;
  periodEnd: string;
  revenues: { accounts: AccountBalanceSummary[]; total: number };
  expenses: { accounts: AccountBalanceSummary[]; total: number };
  netIncome: number;                  // Total Revenues - Total Expenses
}

export interface AccountsReceivableAgingSummary {
  counterpartyId: string;
  current: number;                    // 0-30 days
  days31to60: number;
  days61to90: number;
  over90Days: number;
  totalOutstanding: number;
}
```

#### 2.1.3 Core Service Signatures & Class Methods

```typescript
// src/lib/financial/double-entry-engine.ts

import { WorldModel } from "../runtime/world-model";
import { CryptographicLedger } from "../crypto/ledger";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { RuntimeEventBus } from "../runtime/events";
import {
  AccountDefinition,
  AccountType,
  JournalEntry,
  JournalLine,
  IExchangeRateProvider,
  TrialBalanceReport,
  BalanceSheetReport,
  ProfitAndLossReport,
  AccountsReceivableAgingSummary,
} from "./types";

export abstract class DoubleEntryFinancialEngine {
  constructor(
    protected readonly tenantId: string,
    protected readonly worldModel: WorldModel,
    protected readonly ledger: CryptographicLedger,
    protected readonly tracker: StateFootprintTracker,
    protected readonly eventBus: RuntimeEventBus,
    protected readonly rateProvider: IExchangeRateProvider,
    protected readonly functionalCurrency: string = "USD"
  ) {}

  // Dynamic Chart of Accounts Registration
  public abstract registerAccount(
    account: Omit<AccountDefinition, "tenantId" | "createdAt" | "updatedAt">
  ): AccountDefinition;

  public abstract getAccount(id: string): AccountDefinition | undefined;

  public abstract listAccounts(filter?: {
    type?: AccountType;
    parentId?: string;
    currency?: string;
  }): AccountDefinition[];

  // Journal Posting Engine with Conservation Invariant Enforcement
  public abstract postJournalEntry(params: {
    description: string;
    lines: Array<
      Omit<JournalLine, "id" | "functionalAmount" | "exchangeRate"> & {
        exchangeRate?: number;
      }
    >;
    postedByActorId: string;
    idempotencyKey: string;
    timestamp?: string;
    metadata?: Record<string, unknown>;
  }): Promise<JournalEntry>;

  // Compensating Reversal Postings
  public abstract reverseJournalEntry(
    entryId: string,
    reversalReason: string,
    actorId: string
  ): Promise<JournalEntry>;

  // Continuous Financial Reports
  public abstract generateTrialBalance(asOfTimestamp?: string): TrialBalanceReport;

  public abstract generateBalanceSheet(asOfTimestamp?: string): BalanceSheetReport;

  public abstract generateProfitAndLoss(
    periodStart: string,
    periodEnd: string
  ): ProfitAndLossReport;

  public abstract getARAging(counterpartyId?: string): AccountsReceivableAgingSummary[];
}
```

#### 2.1.4 Acceptance Criteria Checklist
- [ ] **Conservation Invariant Verification**: Every posted journal entry validates $\left|\sum \text{Debits} - \sum \text{Credits}\right| \le 10^{-9}$ in functional currency. Rejects unbalanced entries with `InvariantViolationError`.
- [ ] **Immutable Ledger Persistence**: Journal entries append a `FINANCIAL_JOURNAL_POSTED` block to `CryptographicLedger` with RFC 8785 canonical JSON hash.
- [ ] **State Footprint OCC Compliance**: Every entry posting declares read footprints on touched account versions and write footprints on balances, rejecting conflicting concurrent writes per `arXiv:2610.03140`.
- [ ] **Deterministic Reversals**: Journal entries are strictly append-only. Corrections post a new compensating reversal entry with inverted debits and credits referencing `reversesEntryId`.
- [ ] **Continuous Reporting Integrity**: `generateTrialBalance()` verifies `isBalanced === true` at any point in time without batch closing jobs.
- [ ] **Multi-Currency Balancing**: Lines denominated in foreign currencies convert using validated quotes; foreign exchange variance balances automatically into a designated FX Gain/Loss account.

#### 2.1.5 Boundary Delineation Table

| Feature / Capability | Econara Kernel (Universal Mathematical Substrate) | 3rd-Party Capability Pack (Domain Logic) |
|---|---|---|
| **Ledger Invariants** | Strict double-entry balance check ($\sum D = \sum C$), conservation laws | Industry-specific Chart of Accounts schemas (GAAP, IFRS, French Plan Comptable) |
| **Immutability & Reversals** | Append-only ledger blocks, cryptographic linkage, compensating reversal mechanics | Approval routing for write-offs, dispute workflows, bad debt provisioning |
| **Currency Conversion** | Pluggable rate provider interface, FX gain/loss balancing arithmetic | Live connector adapters to external FX feeds (Bloomberg, OANDA, ECB, Chainlink) |
| **AR / AP Aging** | Commitment-linked balance tracking, dynamic aging calculation | Automated dunning email senders, payment gateway connectors (Stripe, ACH, SWIFT) |
| **Financial Statements** | Deterministic Trial Balance, Balance Sheet, and P&L calculation engines | Executive KPI formatting, statutory tax return compilation, XBRL filings |

#### 2.1.6 Kernel Integration & Touchpoint Mapping
- `src/lib/runtime/invariants.ts`: Reuses `CONSERVATION_EPSILON = 1e-9` and `validateSettlementIntegrity` for cash transfers.
- `src/lib/runtime/world-model.ts`: Currency `Resource` balances synchronize directly with cash/bank accounts in the general ledger.
- `src/lib/runtime/state-footprint.ts`: Incorporates account keys (`financial/accounts/{accountId}/balance`) into State Footprint OCC.
- `src/lib/crypto/ledger.ts`: Appends tamper-evident financial blocks.
- `src/lib/runtime/events.ts`: Emits `journal_posted` and `account_balance_updated` events to the runtime event bus.

---

### 2.2 Step 8: Identity & Authority Substrate

#### 2.2.1 Architectural Blueprint & Cryptographic Authority
In an autonomous enterprise, identity and authority cannot rely on centralized passwords or flat, static RBAC tables. 
- **Cryptographic Actor Graph**: Every actor (autonomous agent, human board member, or external counterparty) is bound to Ed25519 public keys (`src/lib/crypto/keys.ts`) with corporate namespace isolation.
- **Hierarchical Role DAG**: Roles form a Directed Acyclic Graph with cycle detection. Child roles inherit permissions from parent roles with transitive resolution.
- **Capability-Based Access Control (CapBAC)**: Authority is granted via attenuated `CapBACAuthorityToken` instances signed with the issuer's private key. Tokens carry strict temporal validity windows ($[T_{\text{valid}}, T_{\text{expiry}}]$) and state footprint constraints.
- **Delegation State Machine**: Tokens can be sub-delegated only by *attenuating* (narrowing) permissions and decrementing `delegationDepth`. Expanding permissions throws `UnauthorizedError`.
- **Separation of Duties (SoD)**: The engine mathematically guarantees that conflicting roles (e.g., `payment_creator` and `payment_releaser`) cannot be co-exercised for the same operation.

#### 2.2.2 TypeScript Interfaces & Data Contracts

```typescript
// src/lib/identity/types.ts

export type ActorCategory = "agent" | "human" | "system" | "external_company";
export type KeyPurpose = "signing" | "authorization" | "delegation";
export type KeyState = "active" | "revoked" | "rotated";
export type DelegationState = "proposed" | "granted" | "active" | "revoked" | "expired";

/**
 * Cryptographic Public Key Binding
 */
export interface ActorKeyBinding {
  keyId: string;
  publicKeyHex: string;               // 64-character raw hex Ed25519 public key
  purpose: KeyPurpose;
  state: KeyState;
  validFrom: string;
  validUntil?: string;
  revokedAt?: string;
  revocationReason?: string;
}

/**
 * Directed Actor Identity Graph Node
 */
export interface ActorIdentity {
  actorId: string;                    // Universal URN: urn:econara:tenant:{tenantId}:actor:{actorId}
  tenantId: string;                   // Multi-tenancy isolation boundary
  name: string;
  category: ActorCategory;
  keys: ActorKeyBinding[];
  assignedRoles: string[];            // Role IDs
  trustLevel: "low" | "medium" | "high" | "autonomous" | "supervised";
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/**
 * Hierarchical Role Definition
 */
export interface RoleNode {
  roleId: string;                     // e.g. "role:finance:treasury_officer"
  tenantId: string;
  displayName: string;
  description: string;
  inheritsFrom: string[];             // Parent role IDs (DAG structure)
  permittedActions: string[];         // Action wildcards, e.g. ["financial:journal:*", "escrow:reserve"]
  deniedActions?: string[];           // Explicit denies (override allowances)
  maxAutonomousLimit?: number;        // Monetary threshold before requiring human approval
  mutuallyExclusiveWith?: string[];   // Separation of Duties: roles that cannot be co-held
}

/**
 * Attenuated CapBAC Authority Token with Temporal Windows
 */
export interface CapBACAuthorityToken {
  tokenId: string;                    // UUID
  issuerActorId: string;              // Must match signer
  issuerKeyId: string;
  subjectActorId: string;             // Grantee actor
  audienceTenantId: string;           // Target tenant
  actionPattern: string;              // e.g. "financial:transfer" or "resources:reserve"
  constraints: {
    maxAmount?: number;
    resourceIds?: string[];
    allowedCounterparties?: string[];
    stateFootprintScope?: string[];   // Allowed read/write key prefix patterns
  };
  validFrom: string;                  // ISO timestamp
  validUntil: string;                 // ISO timestamp (strict expiration)
  nonce: string;                      // Replay protection nonce
  delegationDepth: number;            // Decremented upon delegation; 0 = non-delegable
  parentTokenId?: string;             // For delegation lineage tracking
  signature: string;                  // Ed25519 signature over RFC 8785 canonical JSON
}

/**
 * Challenge-Response Authentication Handshake
 */
export interface AuthChallenge {
  challengeId: string;
  nonce: string;                      // Cryptographically secure random 32-byte hex
  issuedAt: string;
  expiresAt: string;                  // Max 60 seconds
  audience: string;
}

export interface AuthChallengeResponse {
  challengeId: string;
  actorId: string;
  keyId: string;
  signature: string;                  // Ed25519 signature of nonce + audience
}
```

#### 2.2.3 Core Service Signatures & Class Methods

```typescript
// src/lib/identity/identity-authority-engine.ts

import { CryptographicLedger } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import {
  ActorIdentity,
  ActorKeyBinding,
  RoleNode,
  CapBACAuthorityToken,
  AuthChallenge,
  AuthChallengeResponse,
} from "./types";

export abstract class IdentityAuthorityEngine {
  constructor(
    protected readonly tenantId: string,
    protected readonly ledger: CryptographicLedger,
    protected readonly eventBus: RuntimeEventBus
  ) {}

  // Actor Identity & Key Lifecycle
  public abstract registerActor(
    actor: Omit<ActorIdentity, "tenantId" | "createdAt" | "updatedAt">
  ): ActorIdentity;

  public abstract bindKey(
    actorId: string,
    key: Omit<ActorKeyBinding, "state">
  ): ActorKeyBinding;

  public abstract revokeKey(actorId: string, keyId: string, reason: string): void;

  public abstract getActor(actorId: string): ActorIdentity | undefined;

  // Hierarchical Role DAG & SoD Enforcement
  public abstract defineRole(role: Omit<RoleNode, "tenantId">): RoleNode;

  public abstract assignRole(actorId: string, roleId: string): void;

  public abstract resolveEffectiveRoles(actorId: string): Set<string>;

  public abstract validateSeparationOfDuties(
    actorId: string,
    exercisedAction: string
  ): { isValid: boolean; conflicts: string[] };

  // CapBAC Issuance, Verification & Attenuation
  public abstract issueCapBACToken(
    issuerPrivateKeyHex: string,
    params: Omit<CapBACAuthorityToken, "tokenId" | "nonce" | "signature">
  ): CapBACAuthorityToken;

  public abstract verifyCapBACToken(
    token: CapBACAuthorityToken,
    requiredAction: string,
    context?: {
      amount?: number;
      resourceId?: string;
      counterpartyId?: string;
      footprintKey?: string;
    }
  ): { isValid: boolean; reason?: string };

  public abstract delegateCapBACToken(
    delegatorPrivateKeyHex: string,
    parentToken: CapBACAuthorityToken,
    delegateeActorId: string,
    attenuatedConstraints: CapBACAuthorityToken["constraints"],
    shorterValidUntil: string
  ): CapBACAuthorityToken;

  // Revocation Registry
  public abstract revokeToken(tokenId: string, actorId: string, reason: string): void;

  public abstract isTokenRevoked(tokenId: string): boolean;

  // Challenge-Response Authentication
  public abstract createChallenge(audience: string): AuthChallenge;

  public abstract verifyChallenge(
    challenge: AuthChallenge,
    response: AuthChallengeResponse
  ): boolean;
}

export { IdentityAuthorityEngine as IdentityAuthoritySubstrate };
```

#### 2.2.4 Acceptance Criteria Checklist
- [ ] **Ed25519 Cryptographic Verification**: Every authentication handshake and CapBAC token verifies against the actor's registered Ed25519 public key per RFC 8032.
- [ ] **Temporal Validity Bounding**: Tokens are strictly rejected if `now < validFrom` or `now > validUntil`, with clock skew limited to $\pm 300$ seconds.
- [ ] **Attenuation Invariant**: Delegated tokens can only narrow scopes (decrease financial limits, restrict resource IDs, shorten expiration). Expanding scopes throws `UnauthorizedError`.
- [ ] **Role DAG Cycle Prevention**: Circular role inheritance definitions are detected via DFS and rejected at registration time.
- [ ] **Separation of Duties (SoD) Enforcement**: An actor holding mutually exclusive roles is blocked from self-approving or executing dual-control actions.
- [ ] **O(1) Cascading Revocation**: Revoking a parent token or actor key immediately invalidates all downstream delegated child tokens.

#### 2.2.5 Boundary Delineation Table

| Feature / Capability | Econara Kernel (Universal Mathematical Substrate) | 3rd-Party Capability Pack (Domain Logic) |
|---|---|---|
| **Identity Grounding** | Ed25519 key bindings, actor identity graph, cryptographic challenge-response | Enterprise SSO connectors (Okta, Azure AD, Google Workspace SAML/OIDC) |
| **Authorization Engine** | Attenuated CapBAC tokens, temporal window enforcement, SoD invariant checks | Corporate org-chart synchronization (Workday, BambooHR), department rules |
| **Role Trees** | Role DAG resolution, wildcard pattern matching, transitive expansion | Industry standard role packages (Maritime Safety Officer, AI Cluster Admin) |
| **Key Lifecycle** | Public key registration, rotation, and revocation registry on ledger | Hardware Security Module (HSM), AWS KMS, or YubiKey physical key drivers |

#### 2.2.6 Kernel Integration & Touchpoint Mapping
- `src/lib/kernel/types.ts`: Extends `Actor` (line 13) and `CapabilityToken` (line 380).
- `src/lib/crypto/keys.ts`: Generates and verifies Ed25519 key pairs and signatures.
- `src/lib/runtime/capability-registry.ts`: `checkCapBAC` evaluates tokens via the Identity Authority Substrate.
- `src/lib/runtime/governance.ts`: Evaluates SoD rules to ensure requesters cannot approve their own actions.
- `src/lib/crypto/ledger.ts`: Records `IDENTITY_KEY_BOUND` and `CAPBAC_REVOKED` blocks.

---

### 2.3 Step 9: Contract & Commitment Substrate

#### 2.3.1 Architectural Blueprint & Bilateral FSM
In Econara, contracts are not static PDF documents; they are **active, machine-verifiable bilateral finite state machines (FSMs)**.
- **Deterministic 8-State FSM**: Contracts transition strictly through `draft` $\to$ `proposed` $\to$ `countersigned` $\to$ `active` $\to$ `fulfilled` | `breached` | `terminated` | `disputed`. Transitions require dual Ed25519 cryptographic signatures.
- **Escrow Locking**: When contracts require financial or physical capacity collateral, activation triggers multi-party escrow locking directly in `WorldModel` ($C_{\text{avail}} \to C_{\text{res}}$), posting balanced journal entries in Step 7 under physical conservation laws.
- **Machine-Verifiable SLA Terms**: SLAs define quantitative conditions (e.g., IoT temperature thresholds, delivery deadlines, latency bounds).
- **Merkle Batch Fulfillment Proofs**: Fulfillments are validated by submitting Merkle inclusion proofs ($P = (H_{\text{leaf}}, \text{index}, \text{root}, \text{path})$) anchored in previous ledger blocks, eliminating manual clerical delivery receipts.
- **Append-Only Contract Amendments**: Amendments form a hash-chained lineage tree ($H_{\text{new}} = \text{SHA256}(H_{\text{prev}} + \text{terms})$). Modifying commitments increments `version` without altering immutable historical agreements.

#### 2.3.2 TypeScript Interfaces & Data Contracts

```typescript
// src/lib/contracts/types.ts

export type ContractFSMState =
  | "draft"
  | "proposed"
  | "countersigned"
  | "active"
  | "fulfilled"
  | "breached"
  | "terminated"
  | "disputed";

export interface ContractParty {
  companyId: string;
  role: "proposer" | "counterparty" | "escrow_agent" | "mediator";
  actorId: string;
  publicKeyHex: string;
  signature?: string;
  signedAt?: string;
}

/**
 * Machine-Verifiable SLA Term
 */
export interface SLATerm {
  id: string;
  description: string;
  metric: string;                     // e.g. "delivery_timestamp", "uptime_percentage", "temperature_celsius"
  comparator: "lte" | "gte" | "eq" | "between";
  targetValue: number | string | [number, number];
  penaltyAmount?: number;             // Financial deduction on violation
  penaltyCurrency?: string;
  evidenceType: string;               // e.g. "iot_telemetry", "carrier_waybill", "api_signature"
  gracePeriodMs?: number;
}

/**
 * Reciprocal Valueflows Commitment
 */
export interface BilateralCommitment {
  id: string;
  contractId: string;
  providerCompanyId: string;
  receiverCompanyId: string;
  action: "transfer" | "deliver" | "use" | "work" | "pay";
  resourceSpecification: string;
  quantity: { amount: number; unit: string };
  dueDate: string;
  escrowRequired?: {
    resourceId: string;
    amount: number;
    heldByCompanyId?: string;
  };
  status: "pending" | "locked" | "fulfilled" | "breached" | "released";
  fulfilledEvidenceHash?: string;
}

/**
 * Bilateral Executable Contract Record
 */
export interface ExecutableContract {
  id: string;                         // Contract UUID
  version: number;                    // Incremented on amendment
  parentContractHash?: string;        // SHA-256 of previous version
  state: ContractFSMState;
  parties: ContractParty[];
  commitments: BilateralCommitment[];
  slaTerms: SLATerm[];
  escrowAgreementId?: string;
  contractHash: string;               // RFC 8785 Canonical JSON hash of contract terms
  createdAt: string;
  activatedAt?: string;
  completedAt?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Merkle Batch Fulfillment Proof
 */
export interface MerkleFulfillmentClaim {
  commitmentId: string;
  contractId: string;
  fulfilledQuantity: { amount: number; unit: string };
  fulfillmentEvidence: Record<string, unknown>;
  merkleProof: {
    leafHash: string;
    leafIndex: number;
    root: string;
    path: Array<{ position: "left" | "right"; hash: string }>;
  };
  ledgerAnchorSequence: number;       // Ledger block where root was anchored
}

/**
 * Append-Only Contract Amendment
 */
export interface ContractAmendment {
  amendmentId: string;
  contractId: string;
  amendmentIndex: number;
  previousContractHash: string;
  modifiedCommitments?: Partial<BilateralCommitment>[];
  modifiedSLATerms?: Partial<SLATerm>[];
  signatures: Array<{ actorId: string; signature: string; timestamp: string }>;
  effectiveDate: string;
}
```

#### 2.3.3 Core Service Signatures & Class Methods

```typescript
// src/lib/contracts/contract-commitment-engine.ts

import { WorldModel } from "../runtime/world-model";
import { DoubleEntryFinancialEngine } from "../financial/double-entry-engine";
import { MultiPartyEscrow } from "../network/escrow";
import { CryptographicLedger } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import {
  ExecutableContract,
  ContractAmendment,
  MerkleFulfillmentClaim,
  BilateralCommitment,
  SLATerm,
} from "./types";

export abstract class ContractCommitmentEngine {
  constructor(
    protected readonly companyId: string,
    protected readonly worldModel: WorldModel,
    protected readonly financialEngine: DoubleEntryFinancialEngine,
    protected readonly escrowEngine: MultiPartyEscrow,
    protected readonly ledger: CryptographicLedger,
    protected readonly eventBus: RuntimeEventBus
  ) {}

  // FSM Lifecycle Management
  public abstract draftContract(
    terms: Omit<
      ExecutableContract,
      "id" | "version" | "state" | "contractHash" | "createdAt"
    >
  ): ExecutableContract;

  public abstract signAndPropose(
    contractId: string,
    proposerPrivateKeyHex: string
  ): Promise<ExecutableContract>;

  public abstract countersign(
    contractId: string,
    counterpartyPrivateKeyHex: string
  ): Promise<ExecutableContract>;

  public abstract activateWithEscrow(contractId: string): Promise<ExecutableContract>;

  // Objective Fulfillment & Proof Verification
  public abstract submitMerkleFulfillment(
    claim: MerkleFulfillmentClaim
  ): Promise<{
    isFulfilled: boolean;
    commitment: BilateralCommitment;
  }>;

  // SLA Monitoring & Breach Adjudication
  public abstract evaluateSLA(
    contractId: string,
    telemetryData: Record<string, unknown>
  ): {
    inCompliance: boolean;
    breachedTerms: SLATerm[];
    penaltiesDue: number;
  };

  // Append-Only Amendments
  public abstract proposeAmendment(
    contractId: string,
    amendment: Omit<
      ContractAmendment,
      "amendmentId" | "amendmentIndex" | "previousContractHash" | "signatures"
    >
  ): ContractAmendment;

  public abstract countersignAmendment(
    amendmentId: string,
    counterpartyPrivateKeyHex: string
  ): Promise<ExecutableContract>;
}

export { ContractCommitmentEngine as ContractCommitmentSubstrate };
```

#### 2.3.4 Acceptance Criteria Checklist
- [ ] **State Machine Enforcement**: State transitions adhere strictly to the 8-state FSM; invalid skips (e.g. `draft` $\to$ `active`) throw `InvalidStateTransitionError`.
- [ ] **Dual Ed25519 Digital Signatures**: Transition to `countersigned` requires valid Ed25519 signatures from all participating parties over the RFC 8785 canonical hash of the contract terms.
- [ ] **Zero-Sum Escrow Conservation**: Escrow locking ties directly to `WorldModel` capacity reservation ($C_{\text{avail}} \to C_{\text{res}}$) and general ledger escrow entries without leaking resources.
- [ ] **Merkle Inclusion Proof Verification**: Validates fulfillment claims using `MerkleTree.verifyProof` against roots anchored in historical ledger blocks.
- [ ] **Cryptographic Amendment Lineage**: Amendments preserve the previous contract hash, form an append-only version tree, and require dual countersignatures.

#### 2.3.5 Boundary Delineation Table

| Feature / Capability | Econara Kernel (Universal Mathematical Substrate) | 3rd-Party Capability Pack (Domain Logic) |
|---|---|---|
| **Contract State Machine** | Deterministic FSM lifecycle, dual-signature verification, terms hashing | Legal contract templates (Charter Party, GPU Compute SLA, Master Service Agreement) |
| **Escrow Engine** | Multi-party capacity locking, zero-sum settlement, general ledger postings | Fiat escrow banking bridges, crypto stablecoin smart contract adapters |
| **Fulfillment Verification**| Merkle inclusion proof verification, canonical hash check | Automated IoT telematics collectors, OCR bill of lading verifiers |
| **SLA Adjudication** | Mathematical threshold comparator ($<, \le, >, \ge$), penalty calculation | Domain dispute arbitration heuristics, legal summary generation |
| **Versioning** | Cryptographic amendment chaining, lineage integrity | Redlining diff visualizers for executive contract review |

#### 2.3.6 Kernel Integration & Touchpoint Mapping
- `src/lib/network/types.ts`: Reuses `BilateralContractTerms` and `ValueflowsCommitment`.
- `src/lib/network/escrow.ts`: Drives `MultiPartyEscrow` to reserve and settle capacity across runtimes.
- `src/lib/crypto/merkle.ts`: Executes Merkle proof verification (`MerkleTree.verifyProof`).
- `src/lib/crypto/hasher.ts`: Computes RFC 8785 canonical terms hashes.
- Step 7: Posts balanced journal entries when escrow is funded or settled.

---

### 2.4 Step 10: Workflow Orchestration Substrate (Saga Coordination per arXiv:2608.13900)

#### 2.4.1 Architectural Blueprint & Deterministic Backward Compensation
In distributed multi-agent systems, two-phase commit (2PC) and distributed locks create fatal latency, deadlock vulnerability, and single-point-of-failure risks. 
Grounded in `arXiv:2608.13900` (*"Deterministic Backward Compensation and Event Journaling in Distributed Multi-Agent Sagas"*), Econara replaces distributed locks with **Saga Coordination over Directed Acyclic Graphs (DAGs)**:
- **DAG Dependency Resolution**: Tasks declare dependencies; independent branches execute concurrently (`Promise.allSettled`).
- **State Footprint OCC Guardrails**: Concurrent parallel branches verify Bernstein disjointness per `arXiv:2610.03140`:
  $$(W_A \cap (R_B \cup W_B)) \cup (W_B \cap R_A) = \emptyset$$
  preventing race conditions before dispatch.
- **Deterministic Backward Compensation**: If a task fails after exhausting retries, the engine suspends forward progress and executes compensating actions in **reverse topological order** (LIFO) over the completed task subgraph, restoring system invariants.
- **Exponential Backoff with Full Jitter**: Retries calculate delay using $T = \min(M_{\text{max}}, T_{\text{init}} \cdot 2^{\text{attempt}}) \pm \text{jitter}$, preventing thundering-herd spikes.
- **Dead-Letter Queue (DLQ)**: Poisoned tasks exceeding retry limits route to the DLQ, emitting events to the Executive Cockpit.

#### 2.4.2 TypeScript Interfaces & Data Contracts

```typescript
// src/lib/workflows/types.ts

export type WorkflowState =
  | "pending"
  | "running"
  | "completed"
  | "compensating"
  | "compensated"
  | "failed"
  | "paused";

export type TaskStatus =
  | "pending"
  | "scheduled"
  | "running"
  | "succeeded"
  | "failed"
  | "retrying"
  | "compensating"
  | "compensated"
  | "compensation_failed"
  | "skipped";

export type TaskPriority = "critical" | "high" | "normal" | "low";

/**
 * Exponential Backoff Retry Policy
 */
export interface RetryPolicy {
  maxAttempts: number;               // e.g. 3
  initialIntervalMs: number;          // e.g. 500
  backoffMultiplier: number;          // e.g. 2.0
  maxIntervalMs: number;              // e.g. 30000
  jitter: "full" | "equal" | "none";
  retryableErrorCodes?: string[];     // Transient error codes; empty = retry all except validation
}

/**
 * DAG Task Node Definition
 */
export interface WorkflowTaskDefinition<TInput = unknown, TOutput = unknown> {
  name: string;
  capabilityName: string;             // Action registered in CapabilityRegistry
  dependencies: string[];             // Names of prerequisite tasks
  priority?: TaskPriority;
  timeoutMs?: number;
  retryPolicy?: RetryPolicy;
  inputTransform?: (workflowInput: unknown, dependencyOutputs: Record<string, unknown>) => TInput;
  compensationCapability?: string;    // Action invoked during backward compensation
  compensate?: (input: TInput, output: TOutput | null, context: Record<string, unknown>) => Promise<void>;
}

/**
 * Declarative Workflow Specification
 */
export interface WorkflowDefinition {
  name: string;
  version: string;
  description: string;
  tasks: WorkflowTaskDefinition[];
  defaultTimeoutMs?: number;
  failureStrategy: "compensate_all" | "fail_fast" | "hold_for_manual_intervention";
}

/**
 * Runtime Execution Record for a Task
 */
export interface TaskExecutionRecord {
  taskName: string;
  status: TaskStatus;
  attemptCount: number;
  startedAt?: string;
  completedAt?: string;
  input: unknown;
  output?: unknown;
  error?: string;
  stateFootprint?: Record<string, unknown>;
}

/**
 * Full Workflow DAG Execution State
 */
export interface WorkflowExecutionRecord {
  workflowId: string;
  workflowName: string;
  state: WorkflowState;
  tasks: Record<string, TaskExecutionRecord>;
  completedTasks: string[];
  compensatedTasks: string[];
  initialInput: unknown;
  finalOutput?: unknown;
  error?: string;
  startedAt: string;
  completedAt?: string;
  deadline?: string;
}

/**
 * Dead-Letter Queue (DLQ) Entry
 */
export interface DLQEntry {
  id: string;
  workflowId: string;
  taskName: string;
  attemptCount: number;
  lastError: string;
  payload: unknown;
  enqueuedAt: string;
  status: "unresolved" | "retried" | "discarded";
  resolvedByActorId?: string;
}
```

#### 2.4.3 Core Service Signatures & Class Methods

```typescript
// src/lib/workflows/workflow-engine.ts

import { ManagedCompanyRuntime } from "../runtime/action-runtime";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { SagaLog } from "../sagas/log";
import { CryptographicLedger } from "../crypto/ledger";
import { RuntimeEventBus } from "../runtime/events";
import {
  WorkflowDefinition,
  WorkflowExecutionRecord,
  TaskPriority,
  DLQEntry,
} from "./types";

export abstract class WorkflowOrchestrationEngine {
  constructor(
    protected readonly companyId: string,
    protected readonly actionRuntime: ManagedCompanyRuntime,
    protected readonly footprintTracker: StateFootprintTracker,
    protected readonly sagaLog: SagaLog,
    protected readonly ledger: CryptographicLedger,
    protected readonly eventBus: RuntimeEventBus
  ) {}

  // Workflow Registration & DAG Validation
  public abstract registerWorkflow(definition: WorkflowDefinition): void;

  public abstract validateDAG(definition: WorkflowDefinition): {
    isValid: boolean;
    topologicalOrder: string[];
    error?: string;
  };

  // Execution Engine (arXiv:2608.13900)
  public abstract executeWorkflow(
    workflowName: string,
    input: unknown,
    options?: { priority?: TaskPriority; deadlineMs?: number }
  ): Promise<WorkflowExecutionRecord>;

  // Backward Compensation Planner
  public abstract executeBackwardCompensation(
    record: WorkflowExecutionRecord,
    failedTaskName: string
  ): Promise<void>;

  // Priority & Dead-Letter Queue Management
  public abstract getDLQEntries(filter?: { status?: DLQEntry["status"] }): DLQEntry[];

  public abstract retryDLQEntry(dlqEntryId: string): Promise<void>;

  public abstract discardDLQEntry(dlqEntryId: string, actorId: string): void;
}

export { WorkflowOrchestrationEngine as WorkflowOrchestrationSubstrate };
```

#### 2.4.4 Acceptance Criteria Checklist
- [ ] **DAG Topological Sorting & Cycle Detection**: Workflow definitions are validated using Tarjan's/DFS algorithm; cyclic dependencies throw `WorkflowValidationError`.
- [ ] **OCC-Protected Concurrent Branch Execution**: Independent tasks execute in parallel only after validating that their State Footprints are mutually disjoint per `arXiv:2610.03140`.
- [ ] **Deterministic Reverse Compensation**: Task failure triggers backward compensation in reverse topological order over the completed task subgraph per `arXiv:2608.13900`.
- [ ] **Exponential Backoff with Full Jitter**: Retries respect configured intervals and max limits without causing thundering-herd issues.
- [ ] **DLQ Routing & Cockpit Event Emission**: Tasks exceeding retry budgets route to DLQ, emitting `workflow_dlq_enqueued` events to the Executive Cockpit SSE stream.
- [ ] **Crash-Resilient State Rehydration**: Every task transition logs to `SagaLog` and `CryptographicLedger`, enabling exact crash recovery.

#### 2.4.5 Boundary Delineation Table

| Feature / Capability | Econara Kernel (Universal Mathematical Substrate) | 3rd-Party Capability Pack (Domain Logic) |
|---|---|---|
| **DAG Resolution** | Cycle detection, topological sorting, dependency resolution, parallel OCC dispatch | Domain business process DAG templates (e.g. Vessel Port Clearance, GPU Cluster Setup) |
| **Compensation Engine** | Deterministic backward compensation planner (arXiv:2608.13900), reverse topological execution | Domain compensation handlers (custom refund calls, container re-routing logic) |
| **Retry & DLQ Substrate**| Exponential backoff calculation, jitter algorithms, DLQ storage & replay | PagerDuty / Slack escalation webhooks, custom automated DLQ repair heuristics |
| **Scheduling Primitives**| Priority queue with EDF scheduling, timeout budgets, timer wheels | Business calendar logic (bank holidays, port demurrage hours, quiet windows) |
| **Saga Logging** | Cryptographic state journaling, crash recovery replay from immutable ledger | BI pipeline extraction (Airflow DAG bridges, Snowflake ETL sync) |

#### 2.4.6 Kernel Integration & Touchpoint Mapping
- `src/lib/sagas/coordinator.ts`: Extends sequential saga coordination into full DAG execution.
- `src/lib/sagas/log.ts`: Reuses `SagaLog` for state journaling on the ledger.
- `src/lib/runtime/action-runtime.ts`: Each DAG task invokes `ManagedCompanyRuntime.executeOperation`, running through the 10-state FSM.
- `src/lib/runtime/state-footprint.ts`: Uses `checkFootprintDisjoint` to ensure concurrent parallel branches do not collide.
- `src/lib/runtime/events.ts`: Emits live workflow status and DLQ events to the Executive Cockpit SSE stream.

---

### 2.5 Step 11: Notification & Escalation Substrate

#### 2.5.1 Architectural Blueprint & Role Predicate Escalation
In an autonomous enterprise, notifications are not chatty clerical emails. They represent **deterministic escalation vectors** triggered when autonomous operations encounter governance boundaries, SLA risks, invariant breaches, or compensation failures:
- **Predicate-Based Routing**: Dynamically resolves recipients using the Step 8 Actor Identity Graph and hierarchical roles, avoiding hardcoded user lists or static emails.
- **Deterministic Escalation Engine**: Multi-tiered policies advance alert status autonomously if unacknowledged within precise temporal bounds ($T_{\text{tier}}$).
- **Headless Channel Transports**: Default In-Memory and Server-Sent Events (SSE) streaming directly to the Executive Cockpit bar (`ExecutiveCockpitBar.tsx`), with pluggable external connectors (Slack, PagerDuty, SendGrid) provided by 3rd-party packs.
- **Formal Lifecycle FSM**: Strict tracking across states (`queued` $\to$ `sent` $\to$ `delivered` $\to$ `acknowledged` $\to$ `acted_upon`).
- **Urgency & Quiet Hours Engine**: Bypasses quiet hours for `critical` and `emergency` severities, while throttling alert storms via sliding-window RFC 8785 canonical idempotency hashing.

#### 2.5.2 TypeScript Interfaces & Data Contracts

```typescript
// src/lib/notifications/types.ts

import { Actor, ActorType, TrustGradient } from "../kernel/types";
import type { RuntimeEvent } from "../runtime/events";

export type NotificationSeverity = "info" | "warning" | "critical" | "emergency";

export type NotificationLifecycleState =
  | "queued"
  | "sent"
  | "delivered"
  | "acknowledged"
  | "acted_upon"
  | "escalated"
  | "timed_out"
  | "failed";

export interface RecipientRolePredicate {
  companyId: string;
  role?: string;
  minTrustLevel?: TrustGradient;
  actorTypes?: ActorType[];
  department?: string;
  customFilter?: (actor: Actor) => boolean;
}

export interface EscalationTier {
  tierNumber: number;
  timeoutSeconds: number;
  target: RecipientRolePredicate;
  channels: string[];                // e.g. ["sse_cockpit", "in_memory", "pagerduty"]
  autoActionOnTimeout?: "escalate" | "reject_operation" | "fail_safe_hold";
}

export interface EscalationPolicy {
  id: string;
  name: string;
  companyId: string;
  triggerConditions: {
    minSeverity: NotificationSeverity;
    eventTypes: string[];
    actionNames?: string[];
  };
  tiers: EscalationTier[];
  isDefault?: boolean;
}

export interface QuietHoursConfig {
  enabled: boolean;
  timezone: string;                  // e.g. "UTC", "America/New_York"
  startHour: number;                 // 0-23
  endHour: number;                   // 0-23
  bypassSeverities: NotificationSeverity[]; // e.g. ["critical", "emergency"]
}

export interface NotificationStatusTransition {
  fromState?: NotificationLifecycleState;
  toState: NotificationLifecycleState;
  timestamp: string;
  actorId?: string;
  channelId?: string;
  reason?: string;
}

export interface NotificationMessage {
  id: string;
  companyId: string;
  policyId?: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  sourceEvent?: RuntimeEvent;
  operationId?: string;
  resourceId?: string;
  recipientPredicate: RecipientRolePredicate;
  resolvedActorIds: string[];
  currentTierIndex: number;
  status: NotificationLifecycleState;
  idempotencyHash: string;           // RFC 8785 canonical hash of (companyId + title + operationId + hour)
  createdAt: string;
  expiresAt?: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  actedUponAt?: string;
  actedUponBy?: string;
  actionResult?: unknown;
  transitions: NotificationStatusTransition[];
  metadata?: Record<string, unknown>;
}

export interface NotificationDeliveryReceipt {
  deliveryId: string;
  notificationId: string;
  channelId: string;
  recipientActorId: string;
  status: "delivered" | "failed" | "buffered";
  deliveredAt: string;
  externalMessageId?: string;
  error?: string;
}

export interface INotificationChannel {
  readonly channelId: string;
  readonly transportType: string;
  deliver(
    notification: NotificationMessage,
    recipient: Actor
  ): Promise<NotificationDeliveryReceipt>;
  isAvailable(): Promise<boolean>;
}
```

#### 2.5.3 Core Service Signatures & Class Methods

```typescript
// src/lib/notifications/notification-engine.ts

import { RuntimeEventBus } from "../runtime/events";
import { Actor } from "../kernel/types";
import {
  NotificationMessage,
  NotificationSeverity,
  RecipientRolePredicate,
  EscalationPolicy,
  QuietHoursConfig,
  INotificationChannel,
} from "./types";

export interface CreateNotificationRequest {
  companyId: string;
  severity: NotificationSeverity;
  title: string;
  body: string;
  predicate: RecipientRolePredicate;
  operationId?: string;
  resourceId?: string;
  sourceEvent?: unknown;
  policyId?: string;
  metadata?: Record<string, unknown>;
}

export abstract class NotificationSubstrate {
  // Transport & Policy Registration
  public abstract registerChannel(channel: INotificationChannel): void;

  public abstract registerEscalationPolicy(policy: EscalationPolicy): void;

  public abstract setQuietHours(companyId: string, actorId: string, config: QuietHoursConfig): void;

  // Main Dispatch Entrypoint
  public abstract dispatchNotification(
    request: CreateNotificationRequest
  ): Promise<NotificationMessage>;

  // Lifecycle Interactivity
  public abstract acknowledge(
    notificationId: string,
    actorId: string,
    note?: string
  ): Promise<NotificationMessage>;

  public abstract recordActedUpon(
    notificationId: string,
    actorId: string,
    actionResult: unknown
  ): Promise<NotificationMessage>;

  // Escalation Timeout Processing
  public abstract processEscalationTimeouts(): Promise<{
    escalatedCount: number;
    timedOutCount: number;
    notifications: NotificationMessage[];
  }>;

  // Recipient Resolution via Step 8 Actor Identity Graph
  public abstract resolveRecipients(predicate: RecipientRolePredicate): Promise<Actor[]>;

  // EventBus Subscription
  public abstract attachToEventBus(eventBus: RuntimeEventBus): void;
}
```

#### 2.5.4 Acceptance Criteria Checklist
- [ ] **Role Predicate Dynamic Resolution**: Resolves candidate actors dynamically using the Step 8 Actor Graph and role inheritance; requires zero static email addresses or usernames.
- [ ] **Complete Lifecycle Audit Trail**: Tracks notifications across `queued` $\to$ `sent` $\to$ `delivered` $\to$ `acknowledged` $\to$ `acted_upon` with complete timestamped transition records.
- [ ] **Autonomous Multi-Tier Escalation**: Automatically advances to Tier $N+1$ when Tier $N$ times out unacknowledged, executing fallback policies if all tiers expire.
- [ ] **Quiet Hours Filtering with Severity Bypass**: Buffers non-critical alerts during quiet hours while immediately passing `critical` and `emergency` alerts.
- [ ] **Sliding-Window Storm Throttling**: Calculates RFC 8785 canonical hashes over recurring alerts, suppressing duplicates within a 60-second window.
- [ ] **Headless Cockpit Delivery**: Dispatches SSE payloads directly to the Executive Cockpit without clerical web forms.

#### 2.5.5 Boundary Delineation Table

| Feature / Capability | Econara Universal Substrate | 3rd-Party Capability Pack |
|---|---|---|
| **Routing Logic** | Role predicate evaluation against Step 8 Actor Graph, tenant isolation | Custom organization chart mapping and departmental alias rules |
| **Escalation Engine** | Multi-tier state machine, timeout timers, and auto-action fallback rules | Industry-specific SLA schedules (e.g. Maritime emergency vs. hospital triage) |
| **Lifecycle FSM** | Deterministic transition tracking (`queued` $\to$ `acted_upon`) | Domain-specific action payload formatting and resolution forms |
| **Channel Transports** | Headless In-Memory channel, SSE Executive Cockpit stream, Webhook POST | External vendor integrations (Slack Bot API, Twilio SMS, SendGrid, PagerDuty) |
| **Delivery Policies** | Sliding-window hash deduplication and quiet-hours evaluation | User notification preferences, language localization, rich HTML templates |

#### 2.5.6 Kernel Integration & Touchpoint Mapping
- `src/lib/runtime/events.ts`: Subscribes directly to `RuntimeEventBus` for governance updates and invariant alerts.
- `src/lib/runtime/governance.ts`: Dispatches approval escalation notifications for $M$-of-$N$ multi-signature governance decisions.
- `src/components/cockpit/ExecutiveCockpitBar.tsx`: Streams high-priority escalation notifications to the Executive Cockpit.
- Step 8: Evaluates role predicates and trust gradients against registered actor identities.

---

### 2.6 Step 12: Audit & Compliance Substrate

#### 2.6.1 Architectural Blueprint & Continuous Cryptographic Verification
Compliance in Econara is **continuous, mathematical, and cryptographic**—never a retrospective clerical audit or screenshot questionnaire:
- **Queryable Ledger & Footprint Search Engine**: Multi-index query layer filtering historical ledger blocks, State Footprints, and capability execution records by sequence, timestamp, actor, and footprint keys.
- **Continuous Policy Rule Engine**: Deterministically validates Separation of Duties (SoD), CapBAC token bounds, and invariant conservation rules before and after state transitions.
- **Cryptographic Data Classification & Retention**: Tiers data from `PUBLIC` to `CRYPTOGRAPHIC_KEY_MATERIAL`. Expired PII is purged using **cryptographic redaction commitments**, satisfying GDPR ("Right to be Forgotten") while strictly preserving immutable ledger hash continuity ($H_n$ remains valid through preserved `payloadHash`).
- **Tamper-Evident Merkle Compliance Reports**: Compiles matching audit records into a binary Merkle tree and signs the canonical root via RFC 8032 Ed25519 over RFC 8785 canonical JSON, producing compliance certificates verifiable offline by third-party regulators without database access.
- **Access Audit Trail**: Every inspection and query on the audit substrate is itself immutably logged to prevent unauthorized surveillance.

#### 2.6.2 TypeScript Interfaces & Data Contracts

```typescript
// src/lib/compliance/types.ts

import { Actor, OperationRecord, OperationState, StateFootprint } from "../kernel/types";
import { LedgerEntry } from "../crypto/ledger";
import { MerkleProof } from "../crypto/merkle";

export type DataClassification =
  | "PUBLIC"
  | "INTERNAL"
  | "CONFIDENTIAL"
  | "RESTRICTED_PII"
  | "CRYPTOGRAPHIC_KEY_MATERIAL";

export type ComplianceStandard = "SOX" | "SOC2" | "GDPR" | "HIPAA" | "CUSTOM";
export type ComplianceRuleSeverity = "advisory" | "warning" | "blocking";

export interface PolicyEvaluationResult {
  ruleId: string;
  ruleName: string;
  passed: boolean;
  severity: ComplianceRuleSeverity;
  violatedConstraints: string[];
  remediation?: string;
  evaluatedAt: string;
  evidenceHash?: string;
}

export interface CompliancePolicyRule {
  id: string;
  name: string;
  standard: ComplianceStandard;
  description: string;
  severity: ComplianceRuleSeverity;
  evaluate: (
    operation: OperationRecord,
    footprint?: StateFootprint,
    context?: Record<string, unknown>
  ) => Promise<PolicyEvaluationResult> | PolicyEvaluationResult;
}

export interface AuditQueryFilter {
  companyId: string;
  fromTimestamp?: string;
  toTimestamp?: string;
  fromSequence?: number;
  toSequence?: number;
  actorId?: string;
  actorType?: string;
  actionNames?: string[];
  stateFootprintKeys?: string[];     // e.g. ["resource:usd-escrow", "account:1010"]
  states?: OperationState[];
  classification?: DataClassification;
  limit?: number;
  offset?: number;
}

export interface AuditQueryResult {
  totalMatches: number;
  entries: LedgerEntry[];
  isChainValid: boolean;
  corruptedIndex?: number;
  executionTimeMs: number;
}

export interface RetentionPolicy {
  id: string;
  companyId: string;
  classification: DataClassification;
  retentionPeriodDays: number;
  actionOnExpiry: "archive" | "redact_pii" | "purge_footprint";
}

export interface RedactionCommitment {
  blockSequence: number;
  originalPayloadHash: string;
  redactedFieldPaths: string[];
  redactedAt: string;
  redactedBy: Actor;
  redactionProofHash: string;        // RFC 8785 hash of justification and cryptographic signature
}

export interface ComplianceReportRequest {
  reportId: string;
  companyId: string;
  title: string;
  standard: ComplianceStandard;
  periodStart: string;
  periodEnd: string;
  ruleIds: string[];
  requestedBy: Actor;
}

export interface OperationAuditAttestation {
  operationId: string;
  sequence: number;
  timestamp: string;
  actionName: string;
  actorId: string;
  leafHash: string;
  merkleProof: MerkleProof;
  policyResults: PolicyEvaluationResult[];
}

export interface ComplianceReportAttestation {
  reportId: string;
  companyId: string;
  standard: ComplianceStandard;
  title: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  generatedBy: Actor;
  summary: {
    totalOperationsAudited: number;
    passedOperations: number;
    violationCount: number;
    complianceScore: number;         // 0.0 to 1.0
  };
  policyEvaluations: Array<{
    ruleId: string;
    ruleName: string;
    evaluatedCount: number;
    passCount: number;
    failCount: number;
  }>;
  merkleRoot: string;
  attestations: OperationAuditAttestation[];
  canonicalDigestHex: string;        // RFC 8785 hash of the entire report payload
  rootAuthoritySignatureHex: string; // RFC 8032 Ed25519 signature
  rootAuthorityPublicKeyHex: string;
}

export interface AccessAuditRecord {
  id: string;
  companyId: string;
  accessorActor: Actor;
  queryFilter: AuditQueryFilter;
  resultCount: number;
  timestamp: string;
  purpose?: string;
  signature?: string;
}
```

#### 2.6.3 Core Service Signatures & Class Methods

```typescript
// src/lib/compliance/compliance-engine.ts

import { CryptographicLedger } from "../crypto/ledger";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { RuntimeEventBus } from "../runtime/events";
import { OperationRecord, StateFootprint } from "../kernel/types";
import {
  CompliancePolicyRule,
  RetentionPolicy,
  AuditQueryFilter,
  AuditQueryResult,
  PolicyEvaluationResult,
  ComplianceReportRequest,
  ComplianceReportAttestation,
  RedactionCommitment,
  AccessAuditRecord,
} from "./types";

export abstract class AuditComplianceSubstrate {
  constructor(
    protected readonly ledger: CryptographicLedger,
    protected readonly tracker: StateFootprintTracker,
    protected readonly eventBus: RuntimeEventBus
  ) {}

  // Rule & Retention Registration
  public abstract registerRule(rule: CompliancePolicyRule): void;

  public abstract registerRetentionPolicy(policy: RetentionPolicy): void;

  // Cryptographic Ledger Query Engine
  public abstract queryAuditTrail(filter: AuditQueryFilter): Promise<AuditQueryResult>;

  // Continuous Policy Evaluation
  public abstract evaluateCompliance(
    operation: OperationRecord,
    footprint?: StateFootprint
  ): Promise<PolicyEvaluationResult[]>;

  public abstract verifySeparationOfDuties(operation: OperationRecord): PolicyEvaluationResult;

  // Merkle Compliance Report Generation & Offline Verification
  public abstract generateComplianceReport(
    request: ComplianceReportRequest,
    signerPrivateKeyHex: string
  ): Promise<ComplianceReportAttestation>;

  public static verifyComplianceReport(
    attestation: ComplianceReportAttestation
  ): { isValid: boolean; reason?: string } {
    throw new Error("not implemented");
  }

  // Automated Retention Enforcement with Cryptographic Redaction
  public abstract enforceRetentionPolicies(): Promise<{
    processedCount: number;
    redactedBlocks: RedactionCommitment[];
  }>;

  // Access Logging
  public abstract logAccess(
    record: Omit<AccessAuditRecord, "id" | "timestamp">
  ): Promise<void>;
}
```

#### 2.6.4 Acceptance Criteria Checklist
- [ ] **Cryptographic Query Engine**: Queries ledger records across time ranges, actors, and State Footprint keys, verifying that hash-chain continuity ($H_n = \text{SHA256}(H_{n-1} + \dots)$) holds across all returned records.
- [ ] **Automated SoD Enforcement**: Blocks or flags any operation where requester and approver IDs match for dual-control actions.
- [ ] **Merkle Inclusion Proof Generation**: Generates binary Merkle trees over matching records and provides valid `MerkleProof` inclusion paths for every audited operation.
- [ ] **RFC 8785 & RFC 8032 Offline Verification**: Attestations serialize to canonical JSON and sign via Ed25519; `verifyComplianceReport` validates offline without database dependencies.
- [ ] **GDPR-Compliant Redaction Proofs**: Zeroes out expired PII while retaining `payloadHash` in ledger blocks, preserving hash-chain continuity and satisfying SOX and GDPR simultaneously.
- [ ] **Tamper Pinpointing**: Immediately identifies the exact sequence number and index of any modified or corrupted ledger block.

#### 2.6.5 Boundary Delineation Table

| Feature / Capability | Econara Universal Substrate | 3rd-Party Capability Pack |
|---|---|---|
| **Audit Query Engine** | Multi-index search over append-only ledger blocks, state footprints, and Merkle roots | Specialized external SQL/NoSQL read-model projections and BI indexing |
| **Policy Engine Core** | Invariant conservation checking, Separation of Duties (SoD), CapBAC token verification | Industry-specific regulatory rule packs (SOX 404, HIPAA Privacy, ISO 27001, IMO Maritime) |
| **Data Classification** | Universal classification taxonomy (`PUBLIC` to `KEY_MATERIAL`) and redaction primitives | Custom data tagging heuristics and domain-specific PII detection regexes |
| **Retention Enforcement** | Ledger hash-preserving redaction commitments and automated expiry triggers | Jurisdiction-specific statutory retention periods (e.g., French vs. US tax law) |
| **Compliance Attestations** | Merkle tree compilation, canonical JSON digest, RFC 8032 Ed25519 root signing | External auditor portal export adapters, PDF rendering, regulatory submission pipelines |

#### 2.6.6 Kernel Integration & Touchpoint Mapping
- `src/lib/crypto/ledger.ts`: Serves as the primary immutable data store for audit queries and integrity validation.
- `src/lib/crypto/merkle.ts`: Constructs Merkle trees and verifies inclusion proofs for compliance reports.
- `src/lib/crypto/hasher.ts`: Computes RFC 8785 canonical hashes of compliance attestations.
- `src/lib/crypto/keys.ts`: Signs compliance reports with the root authority Ed25519 key.
- `src/lib/runtime/state-footprint.ts`: Indexes state footprints to enable auditing of resource access histories.

---

### 2.7 Step 13: Analytics & Metrics Substrate

#### 2.7.1 Architectural Blueprint & Stream-Aggregated Vital Signs
In legacy software, analytics relies on batch ETL pipelines and delayed dashboards. In Econara, analytics is **real-time, invariant-grounded, and mathematically rigorous**:
- **Standard Metric Primitives**: Supports `Counter`, `Gauge`, `Histogram`, and `Summary` metrics backed by bounded memory ring-buffers (preventing memory leaks).
- **Streaming Window Aggregation**: Computes tumbling and sliding window rollups (1m, 5m, 1h, 24h) for count, sum, min, max, average, and quantiles (p50, p90, p99).
- **Kernel Concurrency & Invariant Telemetry**: Tracks resource velocity ($\Delta C / \Delta t$), capacity reserve ratios ($C_{\text{res}} / C_{\text{tot}}$), OCC conflict frequencies ($W_A \cap (R_B \cup W_B) \ne \emptyset$), and saga compensation rates directly from kernel events.
- **Statistical Z-Score Anomaly Bands**: Dynamic moving average $\pm k \cdot \sigma$ bands detect operational deviations in real time and dispatch alerts directly into Step 11 (`NotificationSubstrate`).
- **Executive Vital Signs Streaming**: Aggregates high-level company vital signs and streams them directly to the Executive Cockpit (`ExecutiveCockpitBar.tsx`) via SSE.

#### 2.7.2 TypeScript Interfaces & Data Contracts

```typescript
// src/lib/analytics/types.ts

export type MetricType = "counter" | "gauge" | "histogram" | "summary";
export type AggregationWindow = "1m" | "5m" | "15m" | "1h" | "6h" | "24h" | "7d";

export interface MetricSample {
  name: string;
  type: MetricType;
  value: number;
  labels: Record<string, string>;
  timestamp: string;                 // ISO 8601
}

export interface HistogramConfig {
  boundaries: number[];              // e.g. [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
}

export interface SummaryQuantiles {
  p50: number;
  p90: number;
  p95: number;
  p99: number;
}

export interface WindowedAggregationBucket {
  metricName: string;
  window: AggregationWindow;
  bucketStart: string;
  bucketEnd: string;
  labels: Record<string, string>;
  count: number;
  sum: number;
  min: number;
  max: number;
  avg: number;
  variance?: number;
  stdDev?: number;
  quantiles?: SummaryQuantiles;
}

export interface AnomalyRule {
  id: string;
  name: string;
  metricName: string;
  window: AggregationWindow;
  type: "static_threshold" | "z_score_band" | "rate_of_change";
  threshold?: number;
  comparison?: "gt" | "lt" | "gte" | "lte";
  zScoreMultiplier?: number;         // e.g. 3.0 for 99.7% confidence
  minSampleSize?: number;            // minimum data points before triggering
  severity: "warning" | "critical" | "emergency";
  labels?: Record<string, string>;
}

export interface AnomalyAlertEvent {
  alertId: string;
  ruleId: string;
  metricName: string;
  detectedAt: string;
  observedValue: number;
  expectedValue: number;
  deviation: number;
  zScore?: number;
  severity: "warning" | "critical" | "emergency";
  message: string;
  labels: Record<string, string>;
}

export interface ExecutiveVitalSignsSnapshot {
  companyId: string;
  timestamp: string;
  resourceHealth: {
    totalResources: number;
    healthyCount: number;
    criticalReserveCount: number;
    averageReserveRatio: number;
    highestVelocityResourceId: string;
  };
  concurrencyHealth: {
    activeOperationsPerSec: number;
    occConflictRate: number;         // percentage of operations experiencing state footprint conflict
    p95LatencyMs: number;
  };
  orchestrationHealth: {
    activeSagas: number;
    sagaCompensationRate: number;    // percentage of sagas requiring reverse compensation
    dlqPendingCount: number;
  };
  governanceHealth: {
    pendingApprovalsCount: number;
    oldestPendingApprovalAgeMinutes: number;
  };
}
```

#### 2.7.3 Core Service Signatures & Class Methods

```typescript
// src/lib/analytics/analytics-engine.ts

import { RuntimeEventBus } from "../runtime/events";
import {
  MetricType,
  HistogramConfig,
  AggregationWindow,
  WindowedAggregationBucket,
  AnomalyRule,
  AnomalyAlertEvent,
  ExecutiveVitalSignsSnapshot,
} from "./types";

export abstract class AnalyticsSubstrate {
  // Metric Registration & Ingestion
  public abstract defineHistogram(name: string, config: HistogramConfig): void;

  public abstract incrementCounter(
    name: string,
    delta?: number,
    labels?: Record<string, string>
  ): void;

  public abstract setGauge(
    name: string,
    value: number,
    labels?: Record<string, string>
  ): void;

  public abstract observeHistogram(
    name: string,
    value: number,
    labels?: Record<string, string>
  ): void;

  public abstract observeSummary(
    name: string,
    value: number,
    labels?: Record<string, string>
  ): void;

  // Windowed Aggregations Query Engine
  public abstract queryAggregations(query: {
    metricName: string;
    window: AggregationWindow;
    from: string;
    to: string;
    labels?: Record<string, string>;
  }): Promise<WindowedAggregationBucket[]>;

  // Anomaly Detection Rules & Evaluation
  public abstract registerAnomalyRule(rule: AnomalyRule): void;

  public abstract evaluateAnomalies(): Promise<AnomalyAlertEvent[]>;

  // Executive Cockpit Vital Signs Synthesis
  public abstract getExecutiveVitalSigns(
    companyId: string
  ): Promise<ExecutiveVitalSignsSnapshot>;

  // EventBus Listener Subscription
  public abstract attachToEventBus(eventBus: RuntimeEventBus): void;
}
```

#### 2.7.4 Acceptance Criteria Checklist
- [ ] **Metric Primitives Accuracy**: Counter, Gauge, Histogram, and Summary accurately accumulate and calculate statistics without data drift.
- [ ] **Windowed Rollups**: Computes rolling aggregations (1m, 5m, 1h, 24h) computing sum, avg, min, max, and quantiles (p50, p90, p99) accurately.
- [ ] **Bounded Memory Ring-Buffers**: Implements fixed-capacity ring buffers per metric series, preventing unbounded heap growth under high throughput.
- [ ] **Kernel Concurrency Telemetry**: Tracks OCC conflict rates ($W_A \cap (R_B \cup W_B) \ne \emptyset$) and saga compensation rates from live kernel events.
- [ ] **Statistical Z-Score Anomaly Alerts**: Flags samples deviating by $\pm k \cdot \sigma$ from moving averages and dispatches alerts directly to Step 11 (`NotificationSubstrate`).
- [ ] **Executive Vital Signs Delivery**: Provides a unified snapshot of resource health, OCC contention, and saga health streamed to the Executive Cockpit.

#### 2.7.5 Boundary Delineation Table

| Feature / Capability | Econara Universal Substrate | 3rd-Party Capability Pack |
|---|---|---|
| **Metric Primitives** | In-memory ring-buffered Counter, Gauge, Histogram, Summary engines | External time-series adapters (Prometheus scraper, OpenTelemetry, Datadog) |
| **Streaming Aggregation** | Mathematical tumbling and sliding window buckets (sum, avg, p50, p95, p99) | Complex batch OLAP cubes, historical data warehouses (ClickHouse, Snowflake) |
| **Concurrency & Invariant Metrics** | State Footprint OCC conflict rate, resource velocity, conservation latency | Domain-specific business operational KPIs (freight margins, GPU gross profits) |
| **Anomaly Detection** | Statistical z-score anomaly bands, threshold triggers, invariant drift alerts | Advanced ML predictive models, ARIMA forecasting, neural time-series estimators |
| **Executive Cockpit UI** | Lean, unified Executive Vital Signs streaming payload | Custom administrative analytics dashboards, charting widgets, and BI reports |

#### 2.7.6 Kernel Integration & Touchpoint Mapping
- `src/lib/runtime/events.ts`: Ingests operational events (`fsm_transition`, `capacity_update`, `ledger_block`) from `RuntimeEventBus`.
- `src/lib/runtime/invariants.ts`: Ingests invariant verification timings and resource capacity adjustments.
- `src/lib/runtime/state-footprint.ts`: Tracks OCC collision frequencies and retry rates.
- `src/lib/sagas/coordinator.ts`: Tracks saga compensation occurrences and latency.
- `src/components/cockpit/ExecutiveCockpitBar.tsx`: Receives real-time vital signs via SSE.

---

## 3. Cross-Substrate Architectural Boundary Matrix

To preserve the purity of Econara as an Operating Kernel while providing unlimited flexibility to third-party developers, the table below consolidates the architectural separation between kernel substrates and capability packs:

| Substrate Step | Econara Kernel (Universal Mathematical Substrate) | 3rd-Party Capability Pack (Domain Logic) |
|---|---|---|
| **Step 7: Double-Entry Financial** | $\sum D = \sum C$ balance invariant, immutable ledger posting, FX gain/loss balancing, continuous Trial Balance/Balance Sheet | GAAP / IFRS / French PCG charts of accounts, tax estimation rules, bank feed parsers (Plaid/Yodlee) |
| **Step 8: Identity & Authority** | Ed25519 key bindings, hierarchical role DAGs, attenuated CapBAC tokens, temporal window enforcement, SoD invariants | SAML/OIDC SSO connectors (Okta/Azure), HR org-chart sync (Workday), hardware security module (HSM) drivers |
| **Step 9: Contract & Commitment** | Bilateral 8-state FSM, zero-sum escrow conservation, Merkle SLA fulfillment proof verification, append-only amendment chaining | Legal contract templates (BIMCO Charter Party, GPU SLA), IoT sensor connectors, dispute arbitration workflows |
| **Step 10: Workflow Orchestration** | DAG topological resolution, OCC-protected branch dispatch, deterministic backward compensation (arXiv:2608.13900), DLQ engine | Industry workflow templates (Maritime voyage clearance, AI cluster provisioning), Airflow/Snowflake bridges |
| **Step 11: Notification & Escalation**| Role predicate routing, multi-tier escalation timeouts, headless SSE/In-Memory transports, sliding-window alert deduping | Push notification drivers (Twilio SMS, Slack Bot, PagerDuty), localized rich HTML email templates |
| **Step 12: Audit & Compliance** | Multi-index ledger search, continuous SoD/CapBAC policy checks, GDPR redaction proofs, Merkle-anchored report attestations | Regulatory audit rule packs (SOX 404, HIPAA Security, ISO 27001), regulatory submission exporters |
| **Step 13: Analytics & Metrics** | Ring-buffered Counter/Gauge/Histogram/Summary primitives, streaming window aggregations, z-score anomaly bands, Executive Vitals | External time-series exporters (Prometheus, Datadog), domain BI dashboards, ML predictive models |

---

## 4. Kernel Integration & Touchpoint Mapping (Steps 1–6 Integration Matrix)

The following matrix identifies the exact integration touchpoints connecting the existing Step 1–6 kernel modules to the new Step 7–13 substrates:

| Existing Kernel Module (Steps 1–6) | Primary Source Files | Exported Primitives & Extension Hooks | Extending Substrates (Steps 7–13) | Concrete Integration Mechanism |
|---|---|---|---|---|
| **Resource Conservation & Invariants (Step 1)** | `src/lib/runtime/invariants.ts` | `CONSERVATION_EPSILON`, `validateResourceConservation`, `validateSettlementIntegrity` | Step 7 (Financial), Step 9 (Escrow), Step 13 (Metrics) | Step 7 evaluates $\sum D = \sum C$; Step 9 asserts escrow resource conservation; Step 13 tracks reserve ratios. |
| **State Footprint OCC Engine (Step 1)** | `src/lib/runtime/state-footprint.ts` | `checkFootprintDisjoint`, `StateFootprintTracker`, `ConflictCheckResult` (arXiv:2610.03140) | Step 7 (Accounts), Step 10 (Workflows), Step 12 (Audit), Step 13 (Contention) | Step 10 verifies branch footprints before parallel dispatch; Step 7 locks account keys under OCC; Step 13 tracks contention rate. |
| **World Model & Dynamic Ontology (Step 1)** | `src/lib/runtime/world-model.ts`, `ontology.ts` | `WorldModel`, `DynamicOntologyEngine`, `reserve`, `commitReservation`, `releaseReservation` | Step 7 (Cash accounts), Step 9 (Collateral), Step 8 (Namespaces) | Dynamic COA nodes register via `DynamicOntologyEngine`; cash accounts sync with World Model resource capacities. |
| **Cryptographic Primitives (Step 2)** | `src/lib/crypto/hasher.ts`, `keys.ts`, `merkle.ts` | `canonicalJson` (RFC 8785), `generateKeyPair` (RFC 8032), `MerkleTree`, `verifyProof` | Step 8 (Keys/Tokens), Step 9 (SLA proofs), Step 11 (Dedup), Step 12 (Attestations) | Step 8 signs CapBAC tokens; Step 9 verifies SLA Merkle proofs; Step 12 signs compliance reports; Step 11 hashes alert keys. |
| **Cryptographic Ledger (Step 2)** | `src/lib/crypto/ledger.ts` | `CryptographicLedger`, `append`, `appendDurable`, `verifyIntegrity`, `assertIntegrity` | Step 7 (Journals), Step 8 (Revocations), Step 10 (Saga Log), Step 12 (Audit Queries) | All financial entries, token revocations, saga transitions, and redactions commit as hash-chained blocks. |
| **Capability SDK & 10-State FSM (Step 3)** | `src/lib/kernel/capability-sdk.ts`, `types.ts`, `action-runtime.ts` | `ManagedCompanyRuntime`, `defineCapability`, `OperationRecord`, `FiveWOneHWhich` | Step 8 (CapBAC), Step 10 (Workflow Tasks), Step 11 (Governance) | Step 10 tasks execute operations through the 10-state FSM; Step 8 enforces CapBAC in `checkCapBAC`. |
| **WAL Storage & Rehydration (Step 4)** | `src/lib/runtime/storage/file-wal-adapter.ts`, `rehydration.ts` | `FileWALStorageAdapter`, `RehydrationEngine`, binary framing (`ECONWAL1`), `fsync` | Step 7, Step 8, Step 9, Step 10 | Guarantees synchronous fsync durability and crash recovery for all financial balances and active sagas. |
| **Runtime Event Bus & SSE (Step 5)** | `src/lib/runtime/events.ts`, `stream/route.ts` | `RuntimeEventBus`, `getRuntimeEventBus`, `RuntimeEvent` | Step 11 (Notifications), Step 13 (Analytics), Executive Cockpit | EventBus dispatches real-time events to notification routers, analytics ring-buffers, and SSE cockpit stream. |
| **Telemetry Ingress & Webhooks (Step 6)** | `src/lib/ingress/ingress-engine.ts`, `security.ts` | `IngressEngine`, `IngressSecurityVerifier`, `verifyHMAC`, `verifyEd25519`, `verifyReplay` | Step 9 (SLA Telemetry), Step 11 (Webhook Outbound) | Verifies incoming counterparty telematics against SLA contracts; verifies timestamp nonces against replay. |

---

## 5. Topological Execution Dependency Graph (DAG) & Build Tracks

### 5.1 Topological Build Order DAG

```
                      ┌────────────────────────────────────────┐
                      │ Existing Kernel Primitives (Steps 1–6) │
                      │  - Resource Conservation & OCC Engine  │
                      │  - Cryptographic Ledger & Merkle Trees │
                      │  - Capability SDK & 10-State FSM       │
                      │  - Binary WAL Persistence & EventBus   │
                      └──────────────────┬─────────────────────┘
                                         │
                        ┌────────────────┴────────────────┐
                        ▼                                 ▼
              ┌──────────────────┐               ┌──────────────────┐
              │      Step 8      │               │      Step 1      │
              │   Identity &     │               │   Resource &     │
              │   Authority      │               │   State OCC      │
              └─────────┬────────┘               └────────┬─────────┘
                        │                                 │
                        └───────────────┬─────────────────┘
                                        ▼
                              ┌──────────────────┐
                              │      Step 7      │
                              │   Double-Entry   │
                              │    Financial     │
                              └─────────┬────────┘
                                        │
                                        ▼
                              ┌──────────────────┐
                              │      Step 9      │
                              │   Contract &     │
                              │   Commitment     │
                              └─────────┬────────┘
                                        │
                                        ▼
                              ┌──────────────────┐
                              │     Step 10      │
                              │    Workflow      │
                              │  Orchestration   │
                              │ (Sagas, arXiv)   │
                              └────┬────────┬────┘
                                   │        │
                   ┌───────────────┘        └───────────────┐
                   ▼                                        ▼
         ┌──────────────────┐                     ┌──────────────────┐
         │     Step 11      │                     │     Step 12      │
         │  Notification &  │                     │     Audit &      │
         │    Escalation    │                     │   Compliance     │
         └─────────┬────────┘                     └─────────┬────────┘
                   │                                        │
                   └────────────────┬───────────────────────┘
                                    ▼
                          ┌──────────────────┐
                          │     Step 13      │
                          │   Analytics &    │
                          │     Metrics      │
                          └──────────────────┘
```

### 5.2 Prerequisite & Dependent Matrix

| Step | Substrate Name | Direct Prerequisites | Downstream Dependents | Critical Path Position |
|---|---|---|---|---|
| **Step 8** | Identity & Authority Substrate | Step 1 (Namespaces), Step 2 (Crypto Keys) | Step 7, Step 9, Step 11, Step 12 | **Critical Path Root** |
| **Step 7** | Double-Entry Financial Substrate | Step 1 (Invariants), Step 2 (Ledger), Step 8 (Actors/CapBAC) | Step 9, Step 10, Step 12, Step 13 | **Critical Path** |
| **Step 9** | Contract & Commitment Substrate | Step 2 (Merkle Proofs), Step 7 (Double-Entry/Escrow), Step 8 (Key Signatures) | Step 10, Step 12 | **Critical Path** |
| **Step 10** | Workflow Orchestration Substrate | Step 1 (State Footprint OCC), Step 3 (Capability SDK), Step 7 (Financial), Step 9 (Commitments) | Step 11, Step 12, Step 13 | **Critical Path** |
| **Step 11** | Notification & Escalation Substrate | Step 5 (EventBus), Step 8 (Actor Role Predicates), Step 10 (Saga Timeouts) | Step 13 (Executive Alert Metrics) | Parallel Track B |
| **Step 12** | Audit & Compliance Substrate | Step 1 (State Footprints), Step 2 (Ledger/Merkle), Step 7 (Journals), Step 8 (SoD), Step 10 (Sagas) | Step 13 (Compliance Metrics) | Parallel Track B |
| **Step 13** | Analytics & Metrics Substrate | Step 1 (Capacity), Step 5 (EventBus), Step 7 (Financial Velocity), Step 10 (Sagas), Step 11 (Alerts), Step 12 (Compliance) | None (Terminal Synthesizer) | **Terminal Synthesizer** |

### 5.3 Sequential & Parallel Execution Tracks
1. **Track 1: Cryptographic Authorization & Accounting Foundation**
   - **Step 8 (Identity & Authority)** is built first to establish actor public key bindings and attenuated CapBAC tokens.
   - **Step 7 (Double-Entry Financial)** follows immediately, utilizing Step 8 identity bindings and Step 1 resource conservation invariants to govern balanced journal entries.
2. **Track 2: Bilateral Commitments & Distributed Sagas**
   - **Step 9 (Contract & Commitment)** builds upon Step 7 double-entry escrow and Step 8 dual-signature mechanics.
   - **Step 10 (Workflow Orchestration)** integrates Step 9 commitments and Step 3 capabilities, executing DAGs with deterministic backward compensation per `arXiv:2608.13900`.
3. **Track 3: Governance Escalation & Continuous Compliance (Parallel Track)**
   - **Step 11 (Notification & Escalation)** and **Step 12 (Audit & Compliance)** execute in parallel once Steps 7, 8, 9, and 10 are established.
   - **State Footprint OCC Hazard Analysis & Serialization (`arXiv:2610.03140`)**: While audit queries ($R_{\text{audit}}$) and notification role evaluations ($R_{\text{role}}$) are disjoint read-read sets ($R_{\text{audit}} \cap R_{\text{role}} \ne \emptyset$, allowed under Bernstein condition), when Step 12 performs cryptographic PII redaction mutating an actor entity ($W_{\text{redact}}$), concurrent Step 11 role evaluation on that actor creates a RAW conflict ($W_{\text{redact}} \cap R_{\text{role}} \ne \emptyset$). Such mutating compliance operations acquire exclusive write footprints serialized via standard optimistic concurrency control with exponential backoff retries.
4. **Track 4: Telemetry Synthesis & Executive Vital Signs**
   - **Step 13 (Analytics & Metrics)** closes the Part A stack, ingesting events across all layers, computing rolling aggregations, evaluating z-score anomaly bands, and streaming vital signs to the Executive Cockpit.

---

## 6. Scope, Effort, and Complexity Estimation

The table below provides quantitative engineering estimates, file allocations, critical invariant targets, and primary risk mitigations for the implementation of Steps 7–13:

| Substrate | Relative Complexity | Est. Source Files | Est. Test Files | Est. Total LOC | Critical Invariants & Algorithmic Focus | Primary Risks & Mitigations |
|---|:---:|:---:|:---:|:---:|---|---|
| **Step 7: Double-Entry Financial Substrate** | High | 6–8 | 4–5 | 1,800 – 2,500 | $\left\|\sum D - \sum C\right\| \le 10^{-9}$, dynamic COA hierarchy, multi-currency conversion, cryptographic ledger posting | Precision rounding drift $\rightarrow$ fixed-point micro-cents / BigInt; out-of-order ledger writes $\rightarrow$ sequence block locking |
| **Step 8: Identity & Authority Substrate** | High | 7–9 | 5–6 | 2,000 – 2,800 | RFC 8032 Ed25519 key bindings, hierarchical role DAG (cycle prevention), attenuated CapBAC token minting, SoD invariants | Role inheritance cycles $\rightarrow$ DFS cycle detector; token replay $\rightarrow$ nonce and timestamp validation |
| **Step 9: Contract & Commitment Substrate** | High | 6–8 | 4–5 | 1,700 – 2,400 | Bilateral 8-state FSM, zero-sum escrow conservation, Merkle SLA fulfillment proof verification, append-only amendment chaining | Escrow lock race conditions $\rightarrow$ integrate directly with Step 1 State Footprint OCC; double claims $\rightarrow$ Merkle root anchoring |
| **Step 10: Workflow Orchestration Substrate** | Critical | 8–10 | 6–7 | 2,500 – 3,500 | Distributed Saga coordination (arXiv:2608.13900), deterministic reverse LIFO compensation, DAG topological sort, exponential backoff with full jitter | Partial compensation failures $\rightarrow$ dead-letter queues & human escalation; concurrent step race $\rightarrow$ state footprint disjoint check |
| **Step 11: Notification & Escalation Substrate** | Medium | 5–7 | 4–5 | 1,400 – 2,000 | Dynamic role predicate evaluation over Step 8 graph, multi-tier escalation timeouts, lifecycle FSM tracking, quiet-hours urgency bypass | Alert storms $\rightarrow$ sliding window hash deduping; missed escalations $\rightarrow$ persistent timer queue in storage adapter |
| **Step 12: Audit & Compliance Substrate** | High | 6–8 | 5–6 | 1,900 – 2,600 | Cryptographic ledger query engine, Separation of Duties (SoD) predicates, Merkle compliance attestations (RFC 8785, RFC 8032), GDPR redaction commitments | Query performance on deep ledgers $\rightarrow$ sequence & actor secondary indexes; PII deletion vs ledger immutability $\rightarrow$ cryptographic redaction proofs |
| **Step 13: Analytics & Metrics Substrate** | Medium-High | 6–8 | 4–5 | 1,600 – 2,200 | Time-series metric primitives (Counter, Gauge, Histogram, Summary), rolling window aggregations, statistical z-score anomaly bands, Executive Vital Signs | Memory leaks from unbounded metric labels $\rightarrow$ bounded ring buffers and LRU label eviction; high event bus overhead $\rightarrow$ batched sampling |
| **Total Steps 7–13** | **Overall High** | **44 – 58** | **32 – 39** | **12,900 – 18,000** | **Comprehensive Autonomous Operating Kernel Substrate Stack** | **Modular step-by-step test-driven delivery with 100% test coverage** |

---

## 7. Literature Grounding & GEMINI.md Guardrail Compliance Verification

### 7.1 Peer-Reviewed & Pre-Print Literature Grounding

1. **arXiv:2610.03140 — State Footprint Optimistic Concurrency Control (OCC)**:
   - *Mathematical Formulation*: A transaction $A$ is serializable and non-conflicting with concurrent transaction $B$ if and only if:
     $$(W_A \cap (R_B \cup W_B)) \cup (W_B \cap R_A) = \emptyset$$
   - *Application in Steps 7–13*:
     - **Step 7**: Parallel double-entry journal postings touching disjoint accounts execute concurrently without mutex locks.
     - **Step 9**: Governs concurrent escrow allocations and releases across multiple counterparties.
     - **Step 10**: Resolves parallel execution branches in workflow DAGs without race conditions.
     - **Step 12**: Enables continuous concurrency auditing by logging exact read/write keys touched by past operations.

2. **arXiv:2608.13900 — Distributed Saga Coordination with Deterministic Backward Compensation**:
   - *Mathematical Formulation*: For a distributed sequence of operations $S = [s_1, s_2, \dots, s_n]$, if step $s_k$ fails, the runtime executes compensating actions:
     $$C = [c_{k-1}, \dots, c_1]$$
     in strict reverse topological order (LIFO) until a consistent state is restored.
   - *Application in Steps 7–13*:
     - **Step 10**: Forms the core engine of the Workflow Orchestration Substrate.
     - **Step 7**: Reversing journal entries are posted atomically to undo financial effects of aborted sagas.
     - **Step 9**: Aborted contracts release locked escrow reserves back to participants.
     - **Step 11**: Compensation failures automatically escalate to Tier 3 human governance.

3. **RFC 8785 — JSON Canonicalization Scheme (JCS)**:
   - *Standard Principle*: Guarantees that logically equivalent JSON objects produce identical byte representations through lexicographical key sorting, strict numeric formatting, and uniform whitespace elimination.
   - *Application in Steps 7–13*:
     - **Step 7**: Canonical hashing of balanced journal entry payloads before ledger posting.
     - **Step 8**: Deterministic digest creation for CapBAC authority tokens.
     - **Step 9**: Canonical hashing of bilateral agreement terms for mutual digital countersigning.
     - **Step 11**: Deduplication hash generation for sliding-window alert storm suppression.
     - **Step 12**: Digest generation for Merkle-anchored compliance report attestations.

4. **RFC 8032 — Edwards-Curve Digital Signature Algorithm (Ed25519)**:
   - *Standard Principle*: High-security, timing-attack resistant elliptic curve digital signatures (Curve25519 with SHA-512) providing non-repudiation and offline verification.
   - *Application in Steps 7–13*:
     - **Step 8**: Binding of Actor identities to Ed25519 public keys and signing CapBAC tokens.
     - **Step 9**: Mutual bilateral countersigning of contracts and escrow commitments.
     - **Step 12**: Root authority signing of compliance report attestations.

---

### 7.2 Adherence to GEMINI.md Operating Guardrails

| Guardrail Principle | Requirement | Enforcement in Substrates 7–13 |
|---|---|---|
| **Zero Mock or Synthetic Data** | Never use fake, placeholder, or synthetic data in production runtime pathways. Ground all transitions in authentic events, cryptographic blocks, or real webhooks. | - All financial entries calculate authentic debits and credits and commit to `CryptographicLedger`.<br>- All CapBAC tokens and contracts use real Ed25519 signatures and RFC 8785 hashes.<br>- All compliance reports verify authentic Merkle proofs.<br>- All metrics derive from real operational event streams without synthetic mock data. |
| **Strict Customer-Only UI Surface** | Substrate internals stay strictly headless. Zero backend UI bloat, forms, or clerical queues. Production-grade finish on customer surfaces. | - Substrates 7–13 are 100% headless daemon services.<br>- No clerical ERP forms, CRUD status tables, or ticketing screens are exposed.<br>- Human interaction is restricted exclusively to the Executive Cockpit (`ExecutiveCockpitBar.tsx` vital signs, $M$-of-$N$ governance approval modals, and compliance report downloads). |
| **Universal Primitives & Mathematical Rigor** | Abstract all activity into Universal Resources, Capabilities (5W1H+Which), and Cryptographic Proofs. Enforce mathematical conservation laws continuously. | - Financial substrate enforces $\sum D = \sum C$ and $\text{Assets} = \text{Liabilities} + \text{Equity}$ within $\epsilon = 10^{-9}$.<br>- Escrow commitments enforce zero-sum resource conservation ($C_{\text{tot}} = C_{\text{avail}} + C_{\text{res}}$).<br>- Concurrency is bounded by State Footprint disjointness per `arXiv:2610.03140`. |
| **Palantir Principle: Dynamic Ontology & BYOC** | Never hardcode vertical schemas. Provide dynamic ontology primitives and let customers bring their own code (BYOC). | - Chart of Accounts, SLA metrics, role DAGs, and workflow DAGs are dynamically defined by 3rd-party Capability Packs.<br>- Econara provides the mathematical conservation laws, OCC engine, and cryptographic ledger. |
| **Production Readiness & Minimalism** | Minimal, production-grade implementation. Leverage battle-tested open-source libraries without reinventing wheels. | - All cryptographic and mathematical primitives leverage native Node.js APIs (`node:crypto`, `node:fs`, `node:events`) and standard TypeScript without bloat.<br>- Clean, typed interface contracts guarantee seamless integration with existing Step 1–6 modules. |

---

## 8. Verification Strategy & Execution Protocol

To verify the implementation of each substrate during development, the following execution protocol must be observed:

1. **Test Verification**:
   ```bash
   cd /Users/nikhil/Desktop/Econara
   npx tsx --test tests/**/*.test.ts
   ```
   *Pass Criteria*: All existing 450 tests must pass without regression, alongside newly introduced unit and integration tests for Steps 7–13.

2. **Type Safety & Build Verification**:
   ```bash
   cd /Users/nikhil/Desktop/Econara
   npm run build
   ```
   *Pass Criteria*: Next.js build succeeds with static pages generated and zero TypeScript compilation errors.

3. **Mathematical Invariant Auditing**:
   - Verify double-entry balancing ($\left|\sum D - \sum C\right| \le 10^{-9}$) across 10,000 randomized multi-currency transactions.
   - Verify State Footprint OCC disjointness ($W_A \cap (R_B \cup W_B) = \emptyset$) under high-concurrency parallel workflow execution.
   - Verify reverse LIFO compensation during intentional mid-workflow task failures per `arXiv:2608.13900`.
   - Verify offline cryptographic validity of Merkle compliance attestations using standalone RFC 8032 / RFC 8785 verification tools.

---
*End of Master Build Plan Document `docs/BUILD_PLAN_PART_A.md`*
