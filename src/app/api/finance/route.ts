import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { runtimeService } from "@/lib/runtime-service";
import { OPERATOR_ACTOR_ID } from "@/lib/api/operator-session";
import { EconaraDomainError } from "@/lib/kernel/errors";

const accountTypes = ["asset", "liability", "equity", "revenue", "expense"] as const;
const account = z.object({
  action: z.literal("register_account"),
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(140),
  type: z.enum(accountTypes),
});
const posting = z.object({
  action: z.literal("post_entry"),
  description: z.string().trim().min(1).max(300),
  idempotencyKey: z.string().min(8).max(128),
  lines: z.array(z.object({
    accountId: z.string().max(128),
    direction: z.enum(["debit", "credit"]),
    amount: z.number().positive().finite(),
  })).min(2).max(128),
});
const mutation = z.discriminatedUnion("action", [account, posting]);

export async function GET(request: Request) {
  const companyId = new URL(request.url).searchParams.get("companyId") ?? undefined;
  if (companyId && !runtimeService.hostRuntime.getTenant(companyId)) return NextResponse.json({ error: "Company not found." }, { status: 404 });
  try {
    const { financial } = await runtimeService.ready(companyId);
    return NextResponse.json({
      currency: financial.functionalCurrency,
      trialBalance: financial.generateTrialBalance(),
      entries: financial.listJournalEntries().slice(-20).reverse(),
    });
  } catch (error) {
    console.error("Unable to read financial records:", error);
    return NextResponse.json({ error: "Financial records are unavailable." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const companyId = new URL(request.url).searchParams.get("companyId") ?? undefined;
  if (companyId && !runtimeService.hostRuntime.getTenant(companyId)) return NextResponse.json({ error: "Company not found." }, { status: 404 });
  try {
    const { financial, ledger } = await runtimeService.ready(companyId);
    const change = mutation.parse(await request.json());
    const currency = financial.functionalCurrency;
    if (change.action === "register_account") {
      if (financial.listAccounts().some((row) => row.code === change.code)) {
        return NextResponse.json({ error: "This account code already exists." }, { status: 409 });
      }
      const created = financial.registerAccount({
        id: `account-${randomUUID()}`,
        code: change.code, name: change.name, type: change.type, currency,
        normalBalance: change.type === "asset" || change.type === "expense" ? "debit" : "credit",
        status: "active", isReconciled: false,
      });
      await ledger.flush();
      return NextResponse.json({ account: created }, { status: 201 });
    }

    const accounts = new Set(change.lines.map((line) => line.accountId));
    if (accounts.size < 2) return NextResponse.json({ error: "Use at least two distinct accounts." }, { status: 400 });
    const entry = await financial.postJournalEntry({
      description: change.description, idempotencyKey: change.idempotencyKey, postedByActorId: OPERATOR_ACTOR_ID,
      lines: change.lines.map((line) => ({ ...line, currency })),
    });
    return NextResponse.json({ entry }, { status: 201 });
  } catch (error) {
    if (error instanceof EconaraDomainError || error instanceof SyntaxError || error instanceof z.ZodError) {
      return NextResponse.json({ error: error instanceof EconaraDomainError ? error.message : "Invalid financial request." }, { status: 400 });
    }
    console.error("Unable to post financial record:", error);
    return NextResponse.json({ error: "The financial request could not be saved." }, { status: 503 });
  }
}
