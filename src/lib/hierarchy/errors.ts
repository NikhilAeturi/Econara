import { EconaraDomainError } from "../kernel/errors";

export class HierarchyError extends EconaraDomainError {
  constructor(message: string, code = "ERR_HIERARCHY", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "HierarchyError";
  }
}

export class HierarchyNotFoundError extends HierarchyError {
  public readonly entityType: string;
  public readonly entityId: string;

  constructor(entityType: string, entityId: string) {
    super(`${entityType} '${entityId}' not found`, "ERR_HIERARCHY_NOT_FOUND", { entityType, entityId });
    this.name = "HierarchyNotFoundError";
    this.entityType = entityType;
    this.entityId = entityId;
  }
}

export class HierarchyValidationError extends HierarchyError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_HIERARCHY_VALIDATION", details);
    this.name = "HierarchyValidationError";
  }
}

export class HierarchyConflictError extends HierarchyError {
  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_HIERARCHY_CONFLICT", details);
    this.name = "HierarchyConflictError";
  }
}

export class RoleAttenuationViolationError extends HierarchyError {
  public readonly actorId?: string;
  public readonly scope?: unknown;
  public readonly reason?: string;

  constructor(message: string, details: Record<string, unknown> = {}) {
    super(message, "ERR_ROLE_ATTENUATION_VIOLATION", details);
    this.name = "RoleAttenuationViolationError";
    this.actorId = details.actorId as string | undefined;
    this.scope = details.scope;
    this.reason = details.reason as string | undefined;
  }
}
