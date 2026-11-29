import { readFileSync } from "node:fs";
import { z } from "zod";
import { verifyResourceReceipt } from "../src/lib/core/resource-operations";
import type { ResourceOperationEvent, ResourceReceipt } from "../src/lib/core/resource-types";

const [file, publicKey] = process.argv.slice(2);

try {
  const signer = z.string().regex(/^[a-f0-9]{64}$/).parse(publicKey);
  if (!file) throw new Error("Provide an evidence JSON file and a trusted Ed25519 public key.");
  const exportData = z.object({
    version: z.literal(1), companyId: z.string().min(1), operationId: z.uuid(),
    signerPublicKey: z.literal(signer), receipts: z.array(z.unknown()).min(1),
  }).parse(JSON.parse(readFileSync(file, "utf8")));
  let previousSequence = -1;
  for (const item of exportData.receipts) {
    const receipt = item as ResourceReceipt;
    if (!verifyResourceReceipt(receipt, signer)) throw new Error("A receipt failed signature or ledger hash verification.");
    const event = receipt.entry.payload.event as ResourceOperationEvent;
    if (event.operation.id !== exportData.operationId || event.operation.scope.companyId !== exportData.companyId ||
        receipt.entry.sequence <= previousSequence) {
      throw new Error("The receipt belongs to a different operation, company, or sequence.");
    }
    previousSequence = receipt.entry.sequence;
  }
  process.stdout.write(`Verified ${exportData.receipts.length} signed receipts for ${exportData.operationId}.\n`);
} catch (error) {
  process.stderr.write(`Evidence verification failed. ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
