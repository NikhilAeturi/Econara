import { EconaraDomainError, EconaraErrorJSON } from "../kernel/errors";

export interface FileErrorJSON extends EconaraErrorJSON {
  httpStatus: number;
}

/**
 * Base class for all Unified Files capability domain errors.
 * Extends EconaraDomainError and carries an HTTP status code for API mapping.
 */
export class FileDomainError extends EconaraDomainError {
  public readonly httpStatus: number;

  constructor(
    message: string,
    code: string = "ERR_FILE_DOMAIN",
    httpStatus: number = 500,
    details: Record<string, unknown> = {}
  ) {
    super(message, code, details);
    this.httpStatus = httpStatus;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  public override toJSON(): FileErrorJSON {
    return {
      ...super.toJSON(),
      httpStatus: this.httpStatus,
    };
  }
}

/**
 * 400 Bad Request — Schema or input validation failed.
 */
export class FileValidationError extends FileDomainError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_FILE_VALIDATION", 400, details);
  }
}

/**
 * 400 Bad Request — Illegal path traversal, symlink escape, or forbidden path segment.
 */
export class FilePathTraversalError extends FileDomainError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_FILE_PATH_TRAVERSAL", 400, details);
  }
}

/**
 * 416 Range Not Satisfiable — Invalid or out-of-bounds byte range request.
 */
export class FileRangeError extends FileDomainError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_FILE_RANGE", 416, details);
  }
}

/**
 * 422 Unprocessable Entity — SHA-256 checksum or content integrity verification failed.
 */
export class FileIntegrityError extends FileDomainError {
  public readonly expectedHash?: string;
  public readonly actualHash?: string;

  constructor(
    message: string,
    options: {
      expectedHash?: string;
      actualHash?: string;
      details?: Record<string, unknown>;
    } = {}
  ) {
    super(message, "ERR_FILE_INTEGRITY", 422, {
      expectedHash: options.expectedHash,
      actualHash: options.actualHash,
      ...options.details,
    });
    this.expectedHash = options.expectedHash;
    this.actualHash = options.actualHash;
  }
}

/**
 * 404 Not Found — File, folder, version, blob, repo, or graph target does not exist.
 */
export class FileNotFoundError extends FileDomainError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_FILE_NOT_FOUND", 404, details);
  }
}

/**
 * 403 Forbidden — Actor lacks CapBAC authority or permission for the operation.
 */
export class FileForbiddenError extends FileDomainError {
  constructor(
    message: string,
    code: string = "ERR_FILE_FORBIDDEN",
    details: Record<string, unknown> = {}
  ) {
    super(message, code, 403, details);
  }
}

/**
 * 403 Forbidden — Explicit access control / share grant denial.
 */
export class FileAccessDeniedError extends FileForbiddenError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_FILE_ACCESS_DENIED", details);
  }
}

/**
 * 403 Forbidden — Cross-tenant isolation boundary violation (companyId mismatch).
 */
export class FileTenantIsolationError extends FileForbiddenError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_FILE_TENANT_ISOLATION", details);
  }
}

export const FileTenantMismatchError = FileTenantIsolationError;

/**
 * 409 Conflict — Optimistic Concurrency Control (OCC) version conflict or duplicate edge.
 */
export class FileConflictError extends FileDomainError {
  public readonly fileId?: string;
  public readonly expectedVersion?: number;
  public readonly actualVersion?: number;

  constructor(
    message: string,
    options: {
      fileId?: string;
      expectedVersion?: number;
      actualVersion?: number;
      details?: Record<string, unknown>;
    } = {}
  ) {
    super(message, "ERR_FILE_CONFLICT", 409, {
      fileId: options.fileId,
      expectedVersion: options.expectedVersion,
      actualVersion: options.actualVersion,
      ...options.details,
    });
    this.fileId = options.fileId;
    this.expectedVersion = options.expectedVersion;
    this.actualVersion = options.actualVersion;
  }
}

/**
 * 409 Conflict — Attempted to mutate an immutable deployment snapshot or pin to a mutable ref.
 */
export class DeploymentImmutableError extends FileDomainError {
  constructor(
    message: string,
    code: string = "ERR_DEPLOYMENT_IMMUTABLE",
    details: Record<string, unknown> = {}
  ) {
    super(message, code, 409, details);
  }
}

/**
 * 409 Conflict — Deployment pin verification or immutability contract violation.
 */
export class DeploymentPinViolationError extends DeploymentImmutableError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_DEPLOYMENT_PIN_VIOLATION", details);
  }
}

/**
 * 502 Bad Gateway — Underlying storage provider or Git engine failure.
 */
export class StorageProviderError extends FileDomainError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_STORAGE_PROVIDER", 502, details);
  }
}

/**
 * 501 Not Implemented — Attempted data-plane operation on a planned external storage source.
 */
export class ExternalSourceNotImplementedError extends FileDomainError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_EXTERNAL_SOURCE_NOT_IMPLEMENTED", 501, details);
  }
}
