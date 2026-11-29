export interface ApprovalAudit {
  version: 1;
  reportId: string;
  companyId: string;
  periodStart: string;
  periodEnd: string;
  generatedAt: string;
  generatedBy: string;
  approvalCount: number;
  violations: Array<{ sequence: number; operationId: string; reason: string }>;
  ledgerHead: { sequence: number; hash: string };
  signerPublicKey: string;
  signature: string;
}
