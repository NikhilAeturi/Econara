import { NextRequest, NextResponse } from "next/server";
import { CapBACAttenuator } from "@/lib/identity/capbac";
import type { CapBACAuthorityToken } from "@/lib/identity/types";
import { runtimeService } from "@/lib/runtime-service";
import { FileDomainError } from "./errors";
import type { FileAccessActorContext } from "./permissions";

export interface AuthSuccess {
  ok: true;
  actorId: string;
  companyId: string;
  actor: any;
  actorCtx: FileAccessActorContext;
  token?: CapBACAuthorityToken;
}

export interface AuthFailure {
  ok: false;
  response: NextResponse;
}

export type AuthResult = AuthSuccess | AuthFailure;

export interface AuthOptions {
  requiredAction?: string;
  requireWrite?: boolean;
  footprintKey?: string;
}

export function handleFileApiError(err: unknown): NextResponse {
  if (err instanceof FileDomainError) {
    return NextResponse.json(
      { success: false, error: err.message, code: err.code, details: err.details },
      { status: err.httpStatus }
    );
  }
  if (
    err &&
    typeof err === "object" &&
    "httpStatus" in err &&
    typeof (err as any).httpStatus === "number" &&
    "code" in err
  ) {
    const domainLike = err as { message?: string; code: string; httpStatus: number; details?: unknown };
    return NextResponse.json(
      {
        success: false,
        error: domainLike.message || String(err),
        code: domainLike.code,
        details: domainLike.details,
      },
      { status: domainLike.httpStatus }
    );
  }
  const message = err instanceof Error ? err.message : String(err);
  return NextResponse.json(
    { success: false, error: message, code: "ERR_INTERNAL" },
    { status: 500 }
  );
}

export function parseJsonSafe<T = any>(str: string): T | null {
  try {
    return JSON.parse(str) as T;
  } catch {
    return null;
  }
}

/**
 * Authenticates an incoming API request against Econara's fail-closed CapBAC authority
 * and multi-tenant isolation model.
 */
export async function authenticateFileRequest(
  request: Request | NextRequest,
  options: AuthOptions = {}
): Promise<AuthResult> {
  const actorId = request.headers.get("x-actor-id")?.trim();
  const rawCompanyId = request.headers.get("x-company-id")?.trim();
  const capbacHeader = request.headers.get("x-capbac-token")?.trim();

  // 1. x-actor-id is strictly required
  if (!actorId) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Missing required x-actor-id header", code: "ERR_UNAUTHORIZED" },
        { status: 401 }
      ),
    };
  }

  // 2. Discover actor across tenants
  const allTenants = runtimeService.hostRuntime.listTenants();
  let registeredCompanyId: string | null = null;
  let actorIdentity: any = null;

  for (const t of allTenants) {
    try {
      const rt = runtimeService.getRuntime(t.companyId);
      const found = rt.identity.getActor(actorId);
      if (found) {
        registeredCompanyId = t.companyId;
        actorIdentity = found;
        break;
      }
    } catch {
      // ignore
    }
  }

  if (!actorIdentity) {
    const fallbackRt = runtimeService.identity.getActor(actorId);
    if (fallbackRt) {
      registeredCompanyId = runtimeService.companyId;
      actorIdentity = fallbackRt;
    }
  }

  // If actor does not exist anywhere -> 401
  if (!actorIdentity || !registeredCompanyId) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: `Actor "${actorId}" is not registered`, code: "ERR_ACTOR_NOT_FOUND" },
        { status: 401 }
      ),
    };
  }

  // 3. Resolve target companyId
  let companyId = rawCompanyId || registeredCompanyId;

  // 4. If x-company-id was provided, enforce tenant isolation
  if (rawCompanyId && rawCompanyId !== registeredCompanyId) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: `Tenant isolation violation: actor "${actorId}" belongs to "${registeredCompanyId}", not "${rawCompanyId}"`,
          code: "ERR_TENANT_MISMATCH",
        },
        { status: 403 }
      ),
    };
  }

  const tenantRuntime = runtimeService.getRuntime(companyId);

  // 5. CapBAC token verification if provided
  let tokenObject: CapBACAuthorityToken | undefined;
  if (capbacHeader) {
    let parsed: any = null;
    if (capbacHeader.startsWith("{")) {
      parsed = parseJsonSafe(capbacHeader);
    } else {
      try {
        const decoded = Buffer.from(capbacHeader, "base64url").toString("utf8");
        parsed = parseJsonSafe(decoded);
      } catch {
        parsed = null;
      }
    }

    if (!parsed || typeof parsed !== "object" || !parsed.tokenId || !parsed.signature) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            error: "Malformed or unparseable x-capbac-token header",
            code: "ERR_CAPBAC_TOKEN",
          },
          { status: 401 }
        ),
      };
    }

    tokenObject = parsed as CapBACAuthorityToken;

    // Subject actor ID check
    if (tokenObject.subjectActorId !== actorId) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            error: `CapBAC token subjectActorId "${tokenObject.subjectActorId}" does not match x-actor-id "${actorId}"`,
            code: "ERR_CAPBAC_SUBJECT_MISMATCH",
          },
          { status: 403 }
        ),
      };
    }

    // Audience tenant check
    if (tokenObject.audienceTenantId && tokenObject.audienceTenantId !== companyId) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            error: `CapBAC token audienceTenantId "${tokenObject.audienceTenantId}" does not match tenant "${companyId}"`,
            code: "ERR_CAPBAC_AUDIENCE_MISMATCH",
          },
          { status: 403 }
        ),
      };
    }

    // Look up issuer
    const issuer = tenantRuntime.identity.getActor(tokenObject.issuerActorId);
    if (!issuer) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            error: `CapBAC token issuer "${tokenObject.issuerActorId}" not found in tenant registry`,
            code: "ERR_CAPBAC_ISSUER_NOT_FOUND",
          },
          { status: 403 }
        ),
      };
    }

    const key =
      issuer.keys.find((k: any) => k.keyId === tokenObject!.issuerKeyId) || issuer.keys[0];
    if (!key || key.state !== "active") {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            error: `CapBAC token issuer key "${tokenObject.issuerKeyId}" is not active or missing`,
            code: "ERR_CAPBAC_KEY_INACTIVE",
          },
          { status: 403 }
        ),
      };
    }

    const requiredAction = options.requiredAction || (options.requireWrite ? "files:write" : "files:read");
    const verifyResult = CapBACAttenuator.verifyToken(
      tokenObject,
      key.publicKeyHex,
      requiredAction,
      {
        footprintKey: options.footprintKey,
      },
      (id) => tenantRuntime.identity.isTokenRevoked(id)
    );

    if (!verifyResult.isValid) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            error: verifyResult.reason || "CapBAC token verification failed",
            code: "ERR_CAPBAC_FORBIDDEN",
          },
          { status: 403 }
        ),
      };
    }
  }

  // 6. Role check for write operations
  if (options.requireWrite) {
    const roles: string[] = actorIdentity.assignedRoles || [];
    const isViewer =
      roles.length > 0 &&
      roles.every((r) => r.includes("viewer") || r.includes("read_only")) &&
      !roles.some((r) => r === "*" || r.includes("admin") || r.includes("executive") || r.includes("developer") || r.includes("dispatcher"));

    if (isViewer) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            error: `Actor "${actorId}" lacks write permissions for this operation`,
            code: "ERR_PERMISSION_DENIED",
          },
          { status: 403 }
        ),
      };
    }
  }

  return {
    ok: true,
    actorId,
    companyId,
    actor: actorIdentity,
    actorCtx: {
      actorId,
      companyId,
      capbacToken: tokenObject,
    },
    token: tokenObject,
  };
}
