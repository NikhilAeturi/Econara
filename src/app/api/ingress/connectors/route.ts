import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";

export const dynamic = "force-dynamic";

export async function GET() {
  await runtimeService.ready();
  const connectors = runtimeService.getIngressConnectors();
  const stats = runtimeService.getIngressStats();

  const formatted = connectors.map((c) => {
    const s = stats.find((item) => item.connectorId === c.id);
    return {
      id: c.id,
      name: c.name,
      description: c.description,
      protocol: c.protocol,
      authType: c.auth.type,
      batchingEnabled: Boolean(c.batching?.enabled),
      maxBatchSize: c.batching?.maxBatchSize,
      actionMapped: c.actionMapping?.actionName || null,
      stats: s || null,
    };
  });

  return NextResponse.json({
    companyId: runtimeService.companyId,
    connectors: formatted,
    totalConnectors: formatted.length,
    timestamp: new Date().toISOString(),
  });
}
