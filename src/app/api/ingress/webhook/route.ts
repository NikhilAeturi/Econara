import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { IngressSecurityError } from "@/lib/ingress";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const connectorFromQuery = url.searchParams.get("connector");
    const connectorFromHeader = request.headers.get("x-connector-id");

    const rawBody = await request.text();

    let connectorId = connectorFromQuery || connectorFromHeader;

    if (!connectorId && rawBody) {
      try {
        const parsed = JSON.parse(rawBody);
        connectorId = parsed.connectorId;
      } catch {
        // Ignore JSON parse errors here; ingress engine will validate
      }
    }

    if (!connectorId) {
      return NextResponse.json(
        {
          success: false,
          error: "Missing connector ID (specify via '?connector=<id>' query parameter or 'x-connector-id' header)",
          code: "ERR_MISSING_CONNECTOR_ID",
        },
        { status: 400 }
      );
    }

    // Convert headers to Record<string, string>
    const headersRecord: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headersRecord[key] = value;
    });

    const result = await runtimeService.ingestPayload(connectorId, rawBody, headersRecord);

    return NextResponse.json({
      success: true,
      result,
    });
  } catch (err: any) {
    const statusCode = err instanceof IngressSecurityError && err.code.includes("SIGNATURE") ? 401 : 400;
    return NextResponse.json(
      {
        success: false,
        error: err?.message || String(err),
        code: err?.code || "ERR_INGRESS_FAILED",
      },
      { status: statusCode }
    );
  }
}
