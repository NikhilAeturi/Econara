import { readFileSync } from "node:fs";
import { verifyScopedAuditEvidence } from "../src/lib/core/scoped-audit";

const [file, trustedKey] = process.argv.slice(2);

try {
  if (!file || !trustedKey) throw new Error("Provide an audit JSON file and the company’s trusted Ed25519 public key.");
  const evidence: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!verifyScopedAuditEvidence(evidence, trustedKey)) throw new Error("The audit evidence failed verification.");
  process.stdout.write(`Verified ${evidence.entries.length} signed audit records for ${evidence.companyId} through ledger block ${evidence.ledgerHead.sequence}.\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
