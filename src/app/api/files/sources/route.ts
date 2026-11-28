import { NextRequest, NextResponse } from "next/server";
import { authenticateFileRequest, handleFileApiError } from "@/lib/files/api-auth";
import { FileValidationError } from "@/lib/files/errors";
import { getFileService } from "@/lib/files/runtime-files";
import { StorageProviderKind } from "@/lib/files/types";

export async function GET(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request);
    if (!auth.ok) return auth.response;

    const service = getFileService(auth.companyId);
    const sources = service.listStorageSources(auth.actorCtx);
    const providerDescriptors = service.listProviderDescriptors();

    return NextResponse.json(
      {
        success: true,
        sources,
        providerDescriptors,
      },
      { status: 200 }
    );
  } catch (err) {
    return handleFileApiError(err);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateFileRequest(request, {
      requireWrite: true,
      footprintKey: "files/sources",
    });
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    const {
      name,
      provider,
      implementationStatus,
      description,
      credentialRef,
      config,
    } = body;

    if (!name || typeof name !== "string") {
      throw new FileValidationError("Storage source name is required");
    }
    if (!provider || typeof provider !== "string") {
      throw new FileValidationError("Storage source provider is required");
    }

    const service = getFileService(auth.companyId);
    const source = service.registerStorageSource(
      {
        companyId: auth.companyId,
        name,
        provider: provider as StorageProviderKind,
        implementationStatus,
        description,
        credentialRef,
        config,
        createdByActorId: auth.actorId,
      },
      auth.actorCtx
    );

    return NextResponse.json({ success: true, source }, { status: 201 });
  } catch (err) {
    return handleFileApiError(err);
  }
}
