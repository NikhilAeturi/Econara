import { NextResponse } from "next/server";
import { getOperatorKey } from "@/lib/api/operator-session";
import { runtimeService } from "@/lib/runtime-service";

export const dynamic = "force-dynamic";

export async function GET() {
  let ready = false;
  if (getOperatorKey()) {
    try {
      await runtimeService.ready();
      ready = true;
    } catch (error) {
      console.error("Runtime readiness check failed:", error);
    }
  }
  return NextResponse.json({ ready }, {
    status: ready ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
