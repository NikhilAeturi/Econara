import type { CryptographicLedger, LedgerEntry } from "../crypto/ledger";
import type { HierarchyScope } from "../hierarchy/types";

const type = "CORE_INBOX_ACKNOWLEDGED";

export class InboxAcknowledgments {
  private readonly acknowledgments = new Map<string, Map<string, string>>();

  constructor(private readonly companyId: string, private readonly ledger: CryptographicLedger) {}

  public clear(): void {
    this.acknowledgments.clear();
  }

  public get(actorId: string, itemId: string): string | null {
    return this.acknowledgments.get(actorId)?.get(itemId) ?? null;
  }

  public replay(entry: LedgerEntry): void {
    if (entry.type !== type) return;
    const { companyId, actorId, itemId } = entry.payload;
    if (companyId !== this.companyId || typeof actorId !== "string" || typeof itemId !== "string") {
      throw new Error("Invalid Inbox acknowledgment during recovery.");
    }
    const items = this.acknowledgments.get(actorId) ?? new Map<string, string>();
    if (!items.has(itemId)) items.set(itemId, entry.timestamp);
    this.acknowledgments.set(actorId, items);
  }

  // Called within the resource transaction that checks the actor's access to the item.
  public async acknowledge(actorId: string, itemId: string, scope: HierarchyScope): Promise<string> {
    if (scope.companyId !== this.companyId) throw new Error("Inbox acknowledgment is outside the company.");
    const existing = this.get(actorId, itemId);
    if (existing) return existing;
    const entry = await this.ledger.appendDurable(type, { ...scope, actorId, itemId });
    this.replay(entry);
    return entry.timestamp;
  }
}
