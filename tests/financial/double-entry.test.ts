import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { DoubleEntryFinancialEngine } from "../../src/lib/financial/double-entry-engine";
import { MemoryExchangeRateProvider } from "../../src/lib/financial/exchange-rate";
import { WorldModel } from "../../src/lib/runtime/world-model";
import { CryptographicLedger } from "../../src/lib/crypto/ledger";
import { StateFootprintTracker } from "../../src/lib/runtime/state-footprint";
import { InvariantViolationError } from "../../src/lib/kernel/errors";
import { toMicroUnits, fromMicroUnits } from "../../src/lib/financial/types";
import { runtimeService } from "../../src/lib/runtime-service";

describe("Step 7: Double-Entry Financial Substrate", () => {
  let worldModel: WorldModel;
  let ledger: CryptographicLedger;
  let tracker: StateFootprintTracker;
  let rateProvider: MemoryExchangeRateProvider;
  let financial: DoubleEntryFinancialEngine;

  beforeEach(() => {
    worldModel = new WorldModel("test-tenant");
    ledger = new CryptographicLedger();
    tracker = new StateFootprintTracker();
    rateProvider = new MemoryExchangeRateProvider([
      { fromCurrency: "EUR", toCurrency: "USD", rate: 1.08, timestamp: new Date().toISOString(), source: "ecb" },
      { fromCurrency: "GBP", toCurrency: "USD", rate: 1.28, timestamp: new Date().toISOString(), source: "boe" },
    ]);

    worldModel.registerResource({
      id: "usd-cash",
      companyId: "test-tenant",
      name: "Operating Cash USD",
      type: "currency",
      unit: "USD",
      totalCapacity: 100000,
      availableCapacity: 100000,
      reservedCapacity: 0,
      updatedAt: new Date().toISOString(),
    });

    financial = new DoubleEntryFinancialEngine(
      "test-tenant",
      worldModel,
      ledger,
      tracker,
      undefined,
      rateProvider,
      "USD"
    );

    // Register test Chart of Accounts
    financial.registerAccount({
      id: "acc_1010_cash",
      code: "1010",
      name: "Operating Checking Account",
      type: "asset",
      normalBalance: "debit",
      currency: "USD",
      linkedResourceId: "usd-cash",
      isReconciled: true,
      status: "active",
      description: "Primary cash account",
    });

    financial.registerAccount({
      id: "acc_1200_ar",
      code: "1200",
      name: "Accounts Receivable",
      type: "asset",
      normalBalance: "debit",
      currency: "USD",
      isReconciled: false,
      status: "active",
      metadata: { isAR: true },
    });

    financial.registerAccount({
      id: "acc_2010_ap",
      code: "2010",
      name: "Accounts Payable",
      type: "liability",
      normalBalance: "credit",
      currency: "USD",
      isReconciled: false,
      status: "active",
    });

    financial.registerAccount({
      id: "acc_3010_equity",
      code: "3010",
      name: "Common Contributed Equity",
      type: "equity",
      normalBalance: "credit",
      currency: "USD",
      isReconciled: false,
      status: "active",
    });

    financial.registerAccount({
      id: "acc_4010_rev",
      code: "4010",
      name: "Operating Service Revenue",
      type: "revenue",
      normalBalance: "credit",
      currency: "USD",
      isReconciled: false,
      status: "active",
    });

    financial.registerAccount({
      id: "acc_5010_exp",
      code: "5010",
      name: "Direct Operating Expense",
      type: "expense",
      normalBalance: "debit",
      currency: "USD",
      isReconciled: false,
      status: "active",
    });
  });

  describe("1. Dynamic Chart of Accounts", () => {
    it("should register accounts and prevent duplicate identifiers", () => {
      const acc = financial.getAccount("acc_1010_cash");
      assert.ok(acc);
      assert.equal(acc.code, "1010");
      assert.equal(acc.type, "asset");
      assert.equal(acc.normalBalance, "debit");

      assert.throws(() => {
        financial.registerAccount({
          id: "acc_1010_cash",
          code: "1010-dup",
          name: "Duplicate Cash",
          type: "asset",
          normalBalance: "debit",
          currency: "USD",
          isReconciled: true,
          status: "active",
        });
      }, /already registered/);
    });

    it("should support hierarchical parent accounts and validate parent existence", () => {
      financial.registerAccount({
        id: "acc_1000_current_assets",
        code: "1000",
        name: "Current Assets Rollup",
        type: "asset",
        normalBalance: "debit",
        currency: "USD",
        isReconciled: false,
        status: "active",
      });

      const child = financial.registerAccount({
        id: "acc_1020_petty_cash",
        code: "1020",
        name: "Petty Cash Fund",
        type: "asset",
        normalBalance: "debit",
        parentId: "acc_1000_current_assets",
        currency: "USD",
        isReconciled: false,
        status: "active",
      });

      assert.equal(child.parentId, "acc_1000_current_assets");

      assert.throws(() => {
        financial.registerAccount({
          id: "acc_invalid_child",
          code: "9999",
          name: "Invalid Child",
          type: "asset",
          normalBalance: "debit",
          parentId: "acc_non_existent_parent",
          currency: "USD",
          isReconciled: false,
          status: "active",
        });
      }, /Parent account 'acc_non_existent_parent' not found/);
    });

    it("should filter accounts by type or currency", () => {
      const assets = financial.listAccounts({ type: "asset" });
      assert.equal(assets.length, 2);
      assert.ok(assets.every((a) => a.type === "asset"));

      const usdAccs = financial.listAccounts({ currency: "USD" });
      assert.equal(usdAccs.length, 6);
    });
  });

  describe("2. Balanced Journal Posting & Conservation Invariant", () => {
    it("should post a balanced journal entry and append to cryptographic ledger", async () => {
      const entry = await financial.postJournalEntry({
        description: "Initial owner equity contribution",
        postedByActorId: "actor:executive:cfo",
        idempotencyKey: "idem-contrib-001",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 50000, currency: "USD" },
          { accountId: "acc_3010_equity", direction: "credit", amount: 50000, currency: "USD" },
        ],
      });

      assert.ok(entry.id.startsWith("je-"));
      assert.equal(entry.lines.length, 2);
      assert.ok(entry.ledgerBlockHash);
      assert.equal(entry.isReversed, false);

      const block = ledger.getLatestEntry();
      assert.ok(block);
      assert.equal(block.type, "FINANCIAL_JOURNAL_POSTED");
      assert.equal(block.hash, entry.ledgerBlockHash);
    });

    it("should reject an unbalanced journal entry with InvariantViolationError", async () => {
      await assert.rejects(
        async () => {
          await financial.postJournalEntry({
            description: "Illegal unbalanced posting",
            postedByActorId: "actor:rogue:agent",
            idempotencyKey: "idem-unbalanced-001",
            lines: [
              { accountId: "acc_1010_cash", direction: "debit", amount: 1000, currency: "USD" },
              { accountId: "acc_2010_ap", direction: "credit", amount: 999.5, currency: "USD" },
            ],
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof InvariantViolationError);
          assert.equal(err.name, "InvariantViolationError");
          assert.match(err.message, /Unbalanced journal entry/);
          return true;
        }
      );
    });

    it("should enforce at least two lines per journal entry", async () => {
      await assert.rejects(
        async () => {
          await financial.postJournalEntry({
            description: "Single line entry",
            postedByActorId: "actor:test",
            idempotencyKey: "idem-single-001",
            lines: [{ accountId: "acc_1010_cash", direction: "debit", amount: 100, currency: "USD" }],
          });
        },
        /must contain at least 2 lines/
      );
    });

    it("should enforce strictly positive posting amounts", async () => {
      await assert.rejects(
        async () => {
          await financial.postJournalEntry({
            description: "Negative amount posting",
            postedByActorId: "actor:test",
            idempotencyKey: "idem-negative-001",
            lines: [
              { accountId: "acc_1010_cash", direction: "debit", amount: -100, currency: "USD" },
              { accountId: "acc_2010_ap", direction: "credit", amount: -100, currency: "USD" },
            ],
          });
        },
        /must be strictly positive/
      );
    });

    it("should maintain zero-loss precision with BigInt micro-units (10^6 base)", async () => {
      // 0.1 + 0.2 = 0.30000000000000004 in IEEE 754 floats
      const m1 = toMicroUnits(0.1);
      const m2 = toMicroUnits(0.2);
      const sum = m1 + m2;
      assert.equal(sum, BigInt(300_000));
      assert.equal(fromMicroUnits(sum), 0.3);

      const entry = await financial.postJournalEntry({
        description: "Precision micro-unit test (0.1 + 0.2 = 0.3)",
        postedByActorId: "actor:math:precision",
        idempotencyKey: "idem-precision-001",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 0.1, currency: "USD" },
          { accountId: "acc_1010_cash", direction: "debit", amount: 0.2, currency: "USD" },
          { accountId: "acc_4010_rev", direction: "credit", amount: 0.3, currency: "USD" },
        ],
      });

      assert.equal(entry.lines[0].microAmount, "100000");
      assert.equal(entry.lines[1].microAmount, "200000");
      assert.equal(entry.lines[2].microAmount, "300000");
    });

    it("should be idempotent on identical idempotencyKey", async () => {
      const e1 = await financial.postJournalEntry({
        description: "Idempotent payment",
        postedByActorId: "actor:payment:bot",
        idempotencyKey: "idem-unique-key-xyz",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 250, currency: "USD" },
          { accountId: "acc_4010_rev", direction: "credit", amount: 250, currency: "USD" },
        ],
      });

      const e2 = await financial.postJournalEntry({
        description: "Duplicate call",
        postedByActorId: "actor:payment:bot",
        idempotencyKey: "idem-unique-key-xyz",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 250, currency: "USD" },
          { accountId: "acc_4010_rev", direction: "credit", amount: 250, currency: "USD" },
        ],
      });

      assert.equal(e1.id, e2.id);
      assert.equal(financial.listJournalEntries().length, 1);
    });
  });

  describe("3. Multi-Currency Conversion via ExchangeRateProvider", () => {
    it("should convert foreign currency lines into functional USD amounts", async () => {
      // 1000 EUR at rate 1.08 = 1080 USD
      const entry = await financial.postJournalEntry({
        description: "European client payment in EUR",
        postedByActorId: "actor:intl:billing",
        idempotencyKey: "idem-eur-001",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 1000, currency: "EUR" },
          { accountId: "acc_4010_rev", direction: "credit", amount: 1080, currency: "USD" },
        ],
      });

      const eurLine = entry.lines.find((l) => l.currency === "EUR")!;
      assert.equal(eurLine.amount, 1000);
      assert.equal(eurLine.functionalAmount, 1080);
      assert.equal(eurLine.exchangeRate, 1.08);

      const tb = financial.generateTrialBalance();
      assert.ok(tb.isBalanced);
      assert.equal(tb.totalDebits, 1080);
      assert.equal(tb.totalCredits, 1080);
    });
  });

  describe("4. WorldModel Cash Capacity Synchronization", () => {
    it("should synchronize cash debits and credits with linked WorldModel currency capacity", async () => {
      const initialRes = worldModel.getResource("usd-cash")!;
      assert.equal(initialRes.availableCapacity, 100000);

      // Debit cash $15,000 -> Cash increases by $15,000
      await financial.postJournalEntry({
        description: "Customer invoice collection",
        postedByActorId: "actor:treasury:agent",
        idempotencyKey: "idem-sync-debit-001",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 15000, currency: "USD" },
          { accountId: "acc_4010_rev", direction: "credit", amount: 15000, currency: "USD" },
        ],
      });

      const updatedRes1 = worldModel.getResource("usd-cash")!;
      assert.equal(updatedRes1.availableCapacity, 115000);
      assert.equal(updatedRes1.totalCapacity, 115000);

      // Credit cash $5,000 -> Cash decreases by $5,000
      await financial.postJournalEntry({
        description: "Supplier vendor payment",
        postedByActorId: "actor:treasury:agent",
        idempotencyKey: "idem-sync-credit-001",
        lines: [
          { accountId: "acc_5010_exp", direction: "debit", amount: 5000, currency: "USD" },
          { accountId: "acc_1010_cash", direction: "credit", amount: 5000, currency: "USD" },
        ],
      });

      const updatedRes2 = worldModel.getResource("usd-cash")!;
      assert.equal(updatedRes2.availableCapacity, 110000);
      assert.equal(updatedRes2.totalCapacity, 110000);
    });
  });

  describe("5. Append-Only Compensating Reversals", () => {
    it("should create an inverted compensating reversal entry without modifying historical records", async () => {
      const original = await financial.postJournalEntry({
        description: "Erroneous fuel expense entry",
        postedByActorId: "actor:logistics:clerk",
        idempotencyKey: "idem-fuel-err-001",
        lines: [
          { accountId: "acc_5010_exp", direction: "debit", amount: 3200, currency: "USD" },
          { accountId: "acc_2010_ap", direction: "credit", amount: 3200, currency: "USD" },
        ],
      });

      const reversal = await financial.reverseJournalEntry(
        original.id,
        "Duplicate invoice submission",
        "actor:audit:supervisor"
      );

      assert.ok(reversal.id.startsWith("je-"));
      assert.equal(reversal.reversesEntryId, original.id);
      assert.ok(reversal.description.includes("REVERSAL"));

      // Debits and credits must be inverted
      const expLine = reversal.lines.find((l) => l.accountId === "acc_5010_exp")!;
      const apLine = reversal.lines.find((l) => l.accountId === "acc_2010_ap")!;
      assert.equal(expLine.direction, "credit");
      assert.equal(apLine.direction, "debit");

      // Original must be marked isReversed
      const reloadedOriginal = financial.getJournalEntry(original.id)!;
      assert.equal(reloadedOriginal.isReversed, true);

      // Attempting double-reversal must throw
      await assert.rejects(async () => {
        await financial.reverseJournalEntry(original.id, "Second attempt", "actor:audit:supervisor");
      }, /already been reversed/);

      // Net impact on Trial Balance must be zero
      const tb = financial.generateTrialBalance();
      assert.ok(tb.isBalanced);
      const expSummary = tb.accounts.find((a) => a.accountId === "acc_5010_exp")!;
      assert.equal(expSummary.netBalance, 0);
    });
  });

  describe("6. Continuous On-Demand Financial Reports", () => {
    beforeEach(async () => {
      // 1. Initial Equity Contribution: $100,000
      await financial.postJournalEntry({
        description: "Contributed capital",
        postedByActorId: "actor:exec:founder",
        idempotencyKey: "idem-seed-eq-001",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 100000, currency: "USD" },
          { accountId: "acc_3010_equity", direction: "credit", amount: 100000, currency: "USD" },
        ],
      });

      // 2. Customer Invoiced on Credit (AR): $40,000
      await financial.postJournalEntry({
        description: "Freight charter invoiced to client",
        postedByActorId: "actor:sales:agent",
        idempotencyKey: "idem-seed-ar-001",
        lines: [
          {
            accountId: "acc_1200_ar",
            direction: "debit",
            amount: 40000,
            currency: "USD",
            counterpartyId: "client-nordic-freight",
          },
          { accountId: "acc_4010_rev", direction: "credit", amount: 40000, currency: "USD" },
        ],
      });

      // 3. Operating Expense on Accounts Payable: $15,000
      await financial.postJournalEntry({
        description: "Datacenter server utility bill",
        postedByActorId: "actor:ops:agent",
        idempotencyKey: "idem-seed-ap-001",
        lines: [
          { accountId: "acc_5010_exp", direction: "debit", amount: 15000, currency: "USD" },
          { accountId: "acc_2010_ap", direction: "credit", amount: 15000, currency: "USD" },
        ],
      });
    });

    it("should generate a mathematically balanced Trial Balance", () => {
      const tb = financial.generateTrialBalance();
      assert.ok(tb.isBalanced);
      assert.equal(tb.discrepancy, 0);
      assert.equal(tb.totalDebits, 155000);
      assert.equal(tb.totalCredits, 155000);
    });

    it("should generate a Balance Sheet satisfying Assets = Liabilities + Equity (including Retained Earnings)", () => {
      const bs = financial.generateBalanceSheet();
      assert.ok(bs.isBalanced);

      // Assets: Cash ($100,000) + AR ($40,000) = $140,000
      assert.equal(bs.assets.total, 140000);

      // Liabilities: AP ($15,000) = $15,000
      assert.equal(bs.liabilities.total, 15000);

      // Contributed Equity ($100,000) + Retained Earnings (Rev $40,000 - Exp $15,000 = $25,000) = $125,000
      assert.equal(bs.equity.retainedEarnings, 25000);
      assert.equal(bs.equity.total, 125000);

      // Check Invariant: Assets === Liabilities + Equity
      assert.equal(bs.assets.total, bs.liabilities.total + bs.equity.total);
    });

    it("should generate Profit and Loss report showing net income", () => {
      const pnl = financial.generateProfitAndLoss(
        new Date(Date.now() - 86400 * 1000).toISOString(),
        new Date(Date.now() + 86400 * 1000).toISOString()
      );

      assert.equal(pnl.revenues.total, 40000);
      assert.equal(pnl.expenses.total, 15000);
      assert.equal(pnl.netIncome, 25000);
    });

    it("should compute Accounts Receivable Aging buckets", () => {
      const aging = financial.getARAging("client-nordic-freight");
      assert.equal(aging.length, 1);
      assert.equal(aging[0].counterpartyId, "client-nordic-freight");
      assert.equal(aging[0].current, 40000);
      assert.equal(aging[0].totalOutstanding, 40000);
      assert.equal(aging[0].days31to60, 0);
      assert.equal(aging[0].days61to90, 0);
      assert.equal(aging[0].over90Days, 0);
    });
  });

  describe("7. State Footprint OCC Concurrency Tracking", () => {
    it("should record write footprints for every affected account balance", async () => {
      const entry = await financial.postJournalEntry({
        description: "OCC state footprint verification",
        postedByActorId: "actor:occ:tester",
        idempotencyKey: "idem-occ-001",
        lines: [
          { accountId: "acc_1010_cash", direction: "debit", amount: 1200, currency: "USD" },
          { accountId: "acc_4010_rev", direction: "credit", amount: 1200, currency: "USD" },
        ],
      });

      const history = tracker.getFootprint(entry.id);
      assert.ok(history);
      const writeKeys = Array.from(history.writeSet);
      assert.ok(writeKeys.includes("financial/accounts/acc_1010_cash/balance"));
      assert.ok(writeKeys.includes("financial/accounts/acc_4010_rev/balance"));
    });
  });

  describe("8. EconaraRuntimeService Substrate Integration", () => {
    it("should have initialized the default Chart of Accounts on the runtime singleton", () => {
      const accounts = runtimeService.getChartOfAccounts();
      assert.ok(accounts.length >= 9);

      const cash = accounts.find((a) => a.id === "acc_1010_cash");
      assert.ok(cash);
      assert.equal(cash.linkedResourceId, "usd-escrow");

      const ar = accounts.find((a) => a.id === "acc_1200_ar");
      assert.ok(ar);
      assert.equal(ar.metadata?.isAR, true);

      const tb = runtimeService.getTrialBalance();
      assert.ok(tb.isBalanced);
    });
  });
});
