export type AccountType = "asset" | "liability" | "equity" | "revenue" | "expense";
export type NormalBalance = "debit" | "credit";
export type AccountStatus = "active" | "archived" | "locked";
export type EntryDirection = "debit" | "credit";

export const MICRO_UNIT_BASE = BigInt(1_000_000); // 10^6 fixed-point base (micro-units to prevent IEEE 754 drift)

export function toMicroUnits(amount: number): bigint {
  return BigInt(Math.round(amount * 1_000_000));
}

export function fromMicroUnits(microUnits: bigint): number {
  return Number(microUnits) / 1_000_000;
}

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
  linkedResourceId?: string;          // Optional linkage to WorldModel currency Resource
  isReconciled: boolean;              // Continuously verified against WorldModel resource capacity
  status: AccountStatus;
  description?: string;               // Optional accounting description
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
  amount: number;                     // External API: standard number.
  microAmount?: string;               // BigInt string serialized: integer micro-units
  currency: string;
  functionalAmount: number;           // Amount normalized to company functional currency
  functionalMicroAmount?: string;     // BigInt string serialized: functional currency micro-units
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
  source: string;                     // e.g. "ecb", "chainlink", "treasury_pegged", "fixed"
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
