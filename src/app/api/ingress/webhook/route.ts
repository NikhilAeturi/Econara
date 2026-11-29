import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { IngressSecurityError } from "@/lib/ingress";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const url = new URL(request.url);
    const connectorFromQuery = url.searchParams.get("connector");
    const connectorFromHeader = request.headers.get("x-connector-id");

    const maximum = 1024 * 1024;
    const reader = request.body?.getReader();
    if (!reader) return NextResponse.json({ error: "A webhook payload is required." }, { status: 400 });
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maximum) {
        await reader.cancel();
        return NextResponse.json({ error: "Webhook payload exceeds 1 MB." }, { status: 413 });
      }
      chunks.push(value);
    }
    const rawBody = Buffer.concat(chunks, length);

    let connectorId = connectorFromQuery || connectorFromHeader;

    if (!connectorId && rawBody) {
      try {
        const parsed = JSON.parse(rawBody.toString("utf8"));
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

    if (!runtimeService.ingress.registry.get(connectorId)) {
      return NextResponse.json({ error: "Connector not found." }, { status: 404 });
    }
    const tenant = await runtimeService.ready();
    const result = await runtimeService.ingestPayload(connectorId, rawBody, headersRecord);

    await tenant.ledger.flush();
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
