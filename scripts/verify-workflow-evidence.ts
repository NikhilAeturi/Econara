import { readFileSync } from "node:fs";
import { verifyWorkflowEvidence } from "../src/lib/core/workflow-evidence";

const [file, trustedKey] = process.argv.slice(2);

try {
  if (!file || !trustedKey) throw new Error("Provide an evidence JSON file and the company’s trusted Ed25519 public key.");
  const evidence: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!verifyWorkflowEvidence(evidence, trustedKey)) throw new Error("The workflow evidence failed verification.");
  process.stdout.write(`Verified ${evidence.checkpoints.length} workflow checkpoints and ${evidence.receipts.length} signed receipts for ${evidence.workflowId}.\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
