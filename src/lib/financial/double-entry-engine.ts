import { randomUUID } from "node:crypto";
import { WorldModel } from "../runtime/world-model";
import { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import { StateFootprintTracker } from "../runtime/state-footprint";
import { RuntimeEventBus } from "../runtime/events";
import { InvariantViolationError, EconaraDomainError } from "../kernel/errors";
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
  AccountBalanceSummary,
  MICRO_UNIT_BASE,
  toMicroUnits,
  fromMicroUnits,
} from "./types";

export class FinancialSubstrateError extends EconaraDomainError {
  constructor(message: string, code = "ERR_FINANCIAL_SUBSTRATE", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "FinancialSubstrateError";
  }
}

export class DoubleEntryFinancialEngine {
  public readonly tenantId: string;
  public readonly functionalCurrency: string;
  protected readonly worldModel: WorldModel;
  protected readonly ledger: CryptographicLedger;
  protected readonly tracker: StateFootprintTracker;
  protected readonly eventBus?: RuntimeEventBus;
  protected readonly rateProvider: IExchangeRateProvider;

  private readonly accounts = new Map<string, AccountDefinition>();
  private readonly entries: JournalEntry[] = [];
  private readonly idempotencyIndex = new Map<string, string>(); // key -> entryId

  // Integer micro-unit accumulators: accountId -> BigInt micro-units
  private readonly accountDebitsMicro = new Map<string, bigint>();
  private readonly accountCreditsMicro = new Map<string, bigint>();

  constructor(
    tenantId: string,
    worldModel: WorldModel,
    ledger: CryptographicLedger,
    tracker: StateFootprintTracker,
    eventBus?: RuntimeEventBus,
    rateProvider?: IExchangeRateProvider,
    functionalCurrency = "USD"
  ) {
    this.tenantId = tenantId;
    this.worldModel = worldModel;
    this.ledger = ledger;
    this.tracker = tracker;
    this.eventBus = eventBus;
    this.functionalCurrency = functionalCurrency.toUpperCase();
    const sameCurrencyQuote: IExchangeRateProvider["getRate"] = async (from, to, timestamp) => {
      if (from !== to) throw new FinancialSubstrateError("A verified exchange rate is required for this currency pair.", "ERR_RATE_REQUIRED");
      return { fromCurrency: from, toCurrency: to, rate: 1, source: "same_currency", timestamp: timestamp || new Date().toISOString() };
    };
    this.rateProvider = rateProvider ?? {
      getRate: sameCurrencyQuote,
      convert: async (amount, from, to, timestamp) => ({ convertedAmount: amount, quote: await sameCurrencyQuote(from, to, timestamp) }),
    };
  }

  private postingQueue: Promise<unknown> = Promise.resolve();

  // ── 1. Dynamic Chart of Accounts ──

  public registerAccount(
    account: Omit<AccountDefinition, "tenantId" | "createdAt" | "updatedAt">
  ): AccountDefinition {
    if (this.accounts.has(account.id)) {
      throw new FinancialSubstrateError(
        `Account '${account.id}' is already registered in tenant '${this.tenantId}'`,
        "ERR_ACCOUNT_EXISTS",
        { accountId: account.id }
      );
    }

    if (account.parentId && !this.accounts.has(account.parentId)) {
      throw new FinancialSubstrateError(
        `Parent account '${account.parentId}' not found`,
        "ERR_PARENT_ACCOUNT_NOT_FOUND",
        { parentId: account.parentId }
      );
    }

    const now = new Date().toISOString();
    const newAccount: AccountDefinition = {
      ...account,
      tenantId: this.tenantId,
      currency: account.currency ? account.currency.toUpperCase() : this.functionalCurrency,
      isReconciled: Boolean(account.linkedResourceId),
      status: account.status || "active",
      createdAt: now,
      updatedAt: now,
    };

    this.accounts.set(account.id, newAccount);
    this.accountDebitsMicro.set(account.id, BigInt(0));
    this.accountCreditsMicro.set(account.id, BigInt(0));
    this.ledger.append("FINANCIAL_ACCOUNT_REGISTERED", { account: newAccount });

    return { ...newAccount };
  }

  public getAccount(id: string): AccountDefinition | undefined {
    const a = this.accounts.get(id);
    return a ? { ...a } : undefined;
  }

  public listAccounts(filter?: {
    type?: AccountType;
    parentId?: string;
    currency?: string;
  }): AccountDefinition[] {
    let list = Array.from(this.accounts.values());
    if (filter) {
      if (filter.type) list = list.filter((a) => a.type === filter.type);
      if (filter.parentId !== undefined) list = list.filter((a) => a.parentId === filter.parentId);
      const targetCurrency = filter.currency;
      if (targetCurrency) list = list.filter((a) => a.currency === targetCurrency.toUpperCase());
    }
    return list.map((a) => ({ ...a }));
  }

  // ── 2. Balanced Journal Posting Engine ──

  public postJournalEntry(params: Parameters<DoubleEntryFinancialEngine["postEntry"]>[0]): Promise<JournalEntry> {
    const result = this.postingQueue.then(() => this.postEntry(params));
    this.postingQueue = result.catch(() => {});
    return result;
  }

  private async postEntry(params: {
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
  }): Promise<JournalEntry> {
    // 1. Idempotency Check
    if (params.idempotencyKey && this.idempotencyIndex.has(params.idempotencyKey)) {
      const existingId = this.idempotencyIndex.get(params.idempotencyKey)!;
      const existing = this.entries.find((e) => e.id === existingId);
      if (existing) return { ...existing };
    }

    if (!params.lines || params.lines.length < 2) {
      throw new FinancialSubstrateError(
        "A double-entry journal posting must contain at least 2 lines (at least one debit and one credit)",
        "ERR_INVALID_JOURNAL_LINES"
      );
    }

    const timestamp = params.timestamp || new Date().toISOString();
    const entryId = `je-${randomUUID()}`;

    // 2. Resolve accounts & functional amounts
    const processedLines: JournalLine[] = [];
    let totalDebitsMicro = BigInt(0);
    let totalCreditsMicro = BigInt(0);

    for (const rawLine of params.lines) {
      const account = this.accounts.get(rawLine.accountId);
      if (!account) {
        throw new FinancialSubstrateError(
          `Account '${rawLine.accountId}' not found in Chart of Accounts`,
          "ERR_ACCOUNT_NOT_FOUND",
          { accountId: rawLine.accountId }
        );
      }

      if (account.status !== "active") {
        throw new FinancialSubstrateError(
          `Account '${rawLine.accountId}' is '${account.status}' and cannot receive postings`,
          "ERR_ACCOUNT_INACTIVE",
          { accountId: rawLine.accountId }
        );
      }

      if (!Number.isFinite(rawLine.amount) || rawLine.amount <= 0 || (rawLine.direction !== "debit" && rawLine.direction !== "credit")) {
        throw new FinancialSubstrateError(
          `Posting amount must be strictly positive (got ${rawLine.amount})`,
          "ERR_INVALID_AMOUNT"
        );
      }

      const lineCurrency = (rawLine.currency || account.currency).toUpperCase();
      let exchangeRate = rawLine.exchangeRate;
      let functionalAmount: number;

      if (lineCurrency === this.functionalCurrency) {
        exchangeRate = 1.0;
        functionalAmount = rawLine.amount;
      } else if (exchangeRate !== undefined) {
        functionalAmount = rawLine.amount * exchangeRate;
      } else {
        const quote = await this.rateProvider.getRate(lineCurrency, this.functionalCurrency, timestamp);
        exchangeRate = quote.rate;
        functionalAmount = rawLine.amount * exchangeRate;
      }

      if (!Number.isFinite(exchangeRate) || exchangeRate <= 0 || !Number.isFinite(functionalAmount) ||
          !Number.isSafeInteger(Math.round(functionalAmount * 1_000_000)) ||
          !Number.isSafeInteger(Math.round(rawLine.amount * 1_000_000))) {
        throw new FinancialSubstrateError("Amount or exchange rate is outside the supported range.", "ERR_INVALID_AMOUNT");
      }
      const lineMicro = toMicroUnits(rawLine.amount);
      const functionalMicro = toMicroUnits(functionalAmount);
      if (lineMicro <= BigInt(0) || functionalMicro <= BigInt(0)) {
        throw new FinancialSubstrateError("Posting amount is below one micro-unit.", "ERR_INVALID_AMOUNT");
      }

      if (rawLine.direction === "debit") {
        totalDebitsMicro += functionalMicro;
      } else {
        totalCreditsMicro += functionalMicro;
      }

      processedLines.push({
        id: `jl-${randomUUID().slice(0, 8)}`,
        accountId: rawLine.accountId,
        direction: rawLine.direction,
        amount: rawLine.amount,
        microAmount: lineMicro.toString(),
        currency: lineCurrency,
        functionalAmount,
        functionalMicroAmount: functionalMicro.toString(),
        exchangeRate,
        counterpartyId: rawLine.counterpartyId,
        commitmentId: rawLine.commitmentId,
        metadata: rawLine.metadata,
      });
    }

    if (totalDebitsMicro !== totalCreditsMicro) {
      throw new InvariantViolationError("Unbalanced journal entry: debits and credits must balance in functional currency.", {
        invariantName: "DoubleEntryConservationInvariant",
        expected: fromMicroUnits(totalCreditsMicro),
        actual: fromMicroUnits(totalDebitsMicro),
      });
    }

    // 4. State Footprint OCC Declaration
    // Declares write access to all touched account balance state keys
    for (const line of processedLines) {
      this.tracker.recordWrite(entryId, `financial/accounts/${line.accountId}/balance`, {
        before: {
          debits: this.accountDebitsMicro.get(line.accountId)?.toString() || "0",
          credits: this.accountCreditsMicro.get(line.accountId)?.toString() || "0",
        },
        after: { direction: line.direction, functionalAmount: line.functionalAmount },
      });
    }

    // 5. Append to Cryptographic Ledger
    const entryPayload = {
      entryId,
      tenantId: this.tenantId,
      timestamp,
      description: params.description,
      lines: processedLines,
      postedByActorId: params.postedByActorId,
      idempotencyKey: params.idempotencyKey,
      metadata: params.metadata,
    };

    const ledgerBlock = await this.ledger.appendDurable("FINANCIAL_JOURNAL_POSTED", entryPayload);
    const journalEntry = this.applyLedgerEntry(ledgerBlock)!;

    this.tracker.completeOperation(entryId);
    return structuredClone(journalEntry);
  }

  public clearRestoredState(): void {
    this.accounts.clear();
    this.entries.length = 0;
    this.idempotencyIndex.clear();
    this.accountDebitsMicro.clear();
    this.accountCreditsMicro.clear();
  }

  public applyLedgerEntry(entry: LedgerEntry): JournalEntry | undefined {
    if (entry.type === "FINANCIAL_ACCOUNT_REGISTERED") {
      const account = entry.payload.account as AccountDefinition;
      if (account.tenantId !== this.tenantId) throw new Error("Invalid financial account tenant.");
      this.accounts.set(account.id, structuredClone(account));
      return;
    }
    if (entry.type !== "FINANCIAL_JOURNAL_POSTED") return;

    const payload = entry.payload as Omit<JournalEntry, "id" | "sequence" | "isReversed"> & { entryId: string };
    if (payload.tenantId !== this.tenantId) throw new Error("Invalid journal tenant.");
    const reversesEntryId = typeof payload.metadata?.reversesEntryId === "string" ? payload.metadata.reversesEntryId : undefined;
    const journalEntry: JournalEntry = {
      id: payload.entryId, tenantId: this.tenantId, sequence: entry.sequence, timestamp: payload.timestamp,
      description: payload.description, lines: structuredClone(payload.lines), postedByActorId: payload.postedByActorId,
      isReversed: false, reversesEntryId, ledgerBlockHash: entry.hash, idempotencyKey: payload.idempotencyKey, metadata: payload.metadata,
    };

    for (const line of journalEntry.lines) {
      const balances = line.direction === "debit" ? this.accountDebitsMicro : this.accountCreditsMicro;
      const amount = BigInt(line.functionalMicroAmount ?? toMicroUnits(line.functionalAmount));
      balances.set(line.accountId, (balances.get(line.accountId) ?? BigInt(0)) + amount);
      const account = this.accounts.get(line.accountId);
      if (account?.linkedResourceId) this.syncWorldModelCapacity(account, line);
    }
    if (reversesEntryId) {
      const original = this.entries.find((entry) => entry.id === reversesEntryId);
      if (original) original.isReversed = true;
    }
    this.entries.push(journalEntry);
    if (journalEntry.idempotencyKey) this.idempotencyIndex.set(journalEntry.idempotencyKey, journalEntry.id);
    return journalEntry;
  }

  /**
   * Synchronizes cash/bank account movements with WorldModel currency resources.
   * For asset accounts (normal debit balance):
   * - Debit increases cash -> increases available and total capacity.
   * - Credit decreases cash -> decreases available and total capacity.
   */
  private syncWorldModelCapacity(account: AccountDefinition, line: JournalLine): void {
    if (!account.linkedResourceId) return;
    try {
      const res = this.worldModel.getResource(account.linkedResourceId);
      if (!res) return;

      const delta = line.direction === "debit" ? line.functionalAmount : -line.functionalAmount;
      const newAvail = res.availableCapacity + delta;
      const newTotal = res.totalCapacity + delta;

      if (newAvail >= 0 && newTotal >= 0) {
        this.worldModel.updateResource(account.linkedResourceId, {
          availableCapacity: newAvail,
          totalCapacity: newTotal,
        });
      }
    } catch {
      // Non-blocking sync warning
    }
  }

  // ── 3. Compensating Reversals (Strictly Append-Only) ──

  public async reverseJournalEntry(
    entryId: string,
    reversalReason: string,
    actorId: string
  ): Promise<JournalEntry> {
    const original = this.entries.find((e) => e.id === entryId);
    if (!original) {
      throw new FinancialSubstrateError(
        `Journal entry '${entryId}' not found for reversal`,
        "ERR_JOURNAL_NOT_FOUND"
      );
    }

    if (original.isReversed) {
      throw new FinancialSubstrateError(
        `Journal entry '${entryId}' has already been reversed`,
        "ERR_ALREADY_REVERSED"
      );
    }

    // Invert lines: debits become credits, credits become debits
    const invertedLines = original.lines.map((l) => ({
      accountId: l.accountId,
      direction: (l.direction === "debit" ? "credit" : "debit") as "debit" | "credit",
      amount: l.amount,
      currency: l.currency,
      exchangeRate: l.exchangeRate,
      counterpartyId: l.counterpartyId,
      commitmentId: l.commitmentId,
      metadata: { ...l.metadata, reversalOfLineId: l.id },
    }));

    const reversalEntry = await this.postJournalEntry({
      description: `REVERSAL of [${entryId}]: ${reversalReason}`,
      lines: invertedLines,
      postedByActorId: actorId,
      idempotencyKey: `rev-${entryId}`,
      metadata: {
        reversesEntryId: entryId,
        reversalReason,
      },
    });

    original.isReversed = true;
    reversalEntry.reversesEntryId = entryId;

    return reversalEntry;
  }

  public getJournalEntry(id: string): JournalEntry | undefined {
    const e = this.entries.find((item) => item.id === id);
    return e ? { ...e } : undefined;
  }

  public listJournalEntries(): JournalEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  // ── 4. Continuous Financial Reports ──

  public generateTrialBalance(asOfTimestamp?: string): TrialBalanceReport {
    const cutoff = asOfTimestamp ? Date.parse(asOfTimestamp) : Infinity;

    // Accumulate balances up to cutoff
    const debitsByAcc = new Map<string, bigint>();
    const creditsByAcc = new Map<string, bigint>();

    for (const entry of this.entries) {
      if (Date.parse(entry.timestamp) > cutoff) continue;
      for (const line of entry.lines) {
        const micro = toMicroUnits(line.functionalAmount);
        if (line.direction === "debit") {
          const cur = debitsByAcc.get(line.accountId) || BigInt(0);
          debitsByAcc.set(line.accountId, cur + micro);
        } else {
          const cur = creditsByAcc.get(line.accountId) || BigInt(0);
          creditsByAcc.set(line.accountId, cur + micro);
        }
      }
    }

    const summaries: AccountBalanceSummary[] = [];
    let grandTotalDebits = 0;
    let grandTotalCredits = 0;

    for (const [id, acc] of this.accounts.entries()) {
      const dMicro = debitsByAcc.get(id) || BigInt(0);
      const cMicro = creditsByAcc.get(id) || BigInt(0);
      const dNum = fromMicroUnits(dMicro);
      const cNum = fromMicroUnits(cMicro);

      grandTotalDebits += dNum;
      grandTotalCredits += cNum;

      // Net balance according to normal balance
      const netBalance = acc.normalBalance === "debit" ? dNum - cNum : cNum - dNum;

      summaries.push({
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        type: acc.type,
        currency: acc.currency,
        totalDebits: dNum,
        totalCredits: cNum,
        netBalance,
      });
    }

    const discrepancy = Math.abs(grandTotalDebits - grandTotalCredits);
    const isBalanced = discrepancy <= 1e-9;

    return {
      tenantId: this.tenantId,
      asOfTimestamp: asOfTimestamp || new Date().toISOString(),
      accounts: summaries,
      totalDebits: grandTotalDebits,
      totalCredits: grandTotalCredits,
      isBalanced,
      discrepancy,
    };
  }

  public generateBalanceSheet(asOfTimestamp?: string): BalanceSheetReport {
    const tb = this.generateTrialBalance(asOfTimestamp);

    const assetAccs: AccountBalanceSummary[] = [];
    const liabilityAccs: AccountBalanceSummary[] = [];
    const equityAccs: AccountBalanceSummary[] = [];

    let totalAssets = 0;
    let totalLiabilities = 0;
    let totalContributedEquity = 0;
    let totalRevenue = 0;
    let totalExpense = 0;

    for (const acc of tb.accounts) {
      if (acc.type === "asset") {
        assetAccs.push(acc);
        totalAssets += acc.netBalance;
      } else if (acc.type === "liability") {
        liabilityAccs.push(acc);
        totalLiabilities += acc.netBalance;
      } else if (acc.type === "equity") {
        equityAccs.push(acc);
        totalContributedEquity += acc.netBalance;
      } else if (acc.type === "revenue") {
        totalRevenue += acc.netBalance;
      } else if (acc.type === "expense") {
        totalExpense += acc.netBalance;
      }
    }

    // Cumulative Retained Earnings = Revenue - Expense
    const retainedEarnings = totalRevenue - totalExpense;
    const totalEquity = totalContributedEquity + retainedEarnings;

    const discrepancy = Math.abs(totalAssets - (totalLiabilities + totalEquity));
    const isBalanced = discrepancy <= 1e-9;

    return {
      tenantId: this.tenantId,
      asOfTimestamp: asOfTimestamp || new Date().toISOString(),
      assets: { accounts: assetAccs, total: totalAssets },
      liabilities: { accounts: liabilityAccs, total: totalLiabilities },
      equity: { accounts: equityAccs, retainedEarnings, total: totalEquity },
      isBalanced,
    };
  }

  public generateProfitAndLoss(
    periodStart: string,
    periodEnd: string
  ): ProfitAndLossReport {
    const startMs = Date.parse(periodStart);
    const endMs = Date.parse(periodEnd);

    const debitsByAcc = new Map<string, bigint>();
    const creditsByAcc = new Map<string, bigint>();

    for (const entry of this.entries) {
      const entryMs = Date.parse(entry.timestamp);
      if (entryMs < startMs || entryMs > endMs) continue;

      for (const line of entry.lines) {
        const micro = toMicroUnits(line.functionalAmount);
        if (line.direction === "debit") {
          const cur = debitsByAcc.get(line.accountId) || BigInt(0);
          debitsByAcc.set(line.accountId, cur + micro);
        } else {
          const cur = creditsByAcc.get(line.accountId) || BigInt(0);
          creditsByAcc.set(line.accountId, cur + micro);
        }
      }
    }

    const revAccs: AccountBalanceSummary[] = [];
    const expAccs: AccountBalanceSummary[] = [];
    let totalRevenue = 0;
    let totalExpense = 0;

    for (const acc of this.accounts.values()) {
      if (acc.type !== "revenue" && acc.type !== "expense") continue;

      const dNum = fromMicroUnits(debitsByAcc.get(acc.id) || BigInt(0));
      const cNum = fromMicroUnits(creditsByAcc.get(acc.id) || BigInt(0));
      const net = acc.type === "revenue" ? cNum - dNum : dNum - cNum;

      const summary: AccountBalanceSummary = {
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        type: acc.type,
        currency: acc.currency,
        totalDebits: dNum,
        totalCredits: cNum,
        netBalance: net,
      };

      if (acc.type === "revenue") {
        revAccs.push(summary);
        totalRevenue += net;
      } else {
        expAccs.push(summary);
        totalExpense += net;
      }
    }

    return {
      tenantId: this.tenantId,
      periodStart,
      periodEnd,
      revenues: { accounts: revAccs, total: totalRevenue },
      expenses: { accounts: expAccs, total: totalExpense },
      netIncome: totalRevenue - totalExpense,
    };
  }

  public getARAging(counterpartyId?: string): AccountsReceivableAgingSummary[] {
    const now = Date.now();
    const map = new Map<
      string,
      { current: number; days31to60: number; days61to90: number; over90Days: number; total: number }
    >();

    for (const entry of this.entries) {
      for (const line of entry.lines) {
        const acc = this.accounts.get(line.accountId);
        if (!acc || acc.type !== "asset" || (!acc.metadata?.isAR && !acc.id.includes("ar"))) {
          continue;
        }

        const cp = line.counterpartyId || "unknown";
        if (counterpartyId && cp !== counterpartyId) continue;

        if (!map.has(cp)) {
          map.set(cp, { current: 0, days31to60: 0, days61to90: 0, over90Days: 0, total: 0 });
        }
        const bucket = map.get(cp)!;
        const entryAgeDays = Math.floor((now - Date.parse(entry.timestamp)) / (1000 * 86400));
        const amount = line.direction === "debit" ? line.functionalAmount : -line.functionalAmount;

        if (entryAgeDays <= 30) {
          bucket.current += amount;
        } else if (entryAgeDays <= 60) {
          bucket.days31to60 += amount;
        } else if (entryAgeDays <= 90) {
          bucket.days61to90 += amount;
        } else {
          bucket.over90Days += amount;
        }
        bucket.total += amount;
      }
    }

    return Array.from(map.entries()).map(([cpId, b]) => ({
      counterpartyId: cpId,
      current: Math.max(0, b.current),
      days31to60: Math.max(0, b.days31to60),
      days61to90: Math.max(0, b.days61to90),
      over90Days: Math.max(0, b.over90Days),
      totalOutstanding: Math.max(0, b.total),
    }));
  }
}

export { DoubleEntryFinancialEngine as DoubleEntryFinancialSubstrate };
