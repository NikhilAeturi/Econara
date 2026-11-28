import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { FileDomainError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import { runtimeService } from "@/lib/runtime-service";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId") || runtimeService.companyId;
    const inline = searchParams.get("inline") === "1";

    const service = getFileService(companyId);
    const file = service.getFile(id);
    const buffer = await service.getFileContent(id);
    const sha256 = createHash("sha256").update(buffer).digest("hex");

    const headers = new Headers();
    headers.set("Content-Type", file.mimeType || "application/octet-stream");
    headers.set("Content-Length", String(buffer.byteLength));
    headers.set("ETag", `"${sha256}"`);
    headers.set("X-Content-Sha256", sha256);
    headers.set("Cache-Control", "private, max-age=0, must-revalidate");
    headers.set(
      "Content-Disposition",
      `${inline ? "inline" : "attachment"}; filename="${encodeURIComponent(file.name)}"`
    );

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers,
    });
  } catch (err) {
    if (err instanceof FileDomainError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.httpStatus }
      );
    }
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
