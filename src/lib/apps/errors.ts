import { EconaraDomainError } from "../kernel/errors";

export class AppNotFoundError extends EconaraDomainError {
  constructor(appId: string) {
    super(`App '${appId}' not found.`, "ERR_APP_NOT_FOUND", { appId });
    this.name = "AppNotFoundError";
  }
}

export class AppConflictError extends EconaraDomainError {
  constructor(appId: string) {
    super(`App '${appId}' is already installed.`, "ERR_APP_ALREADY_EXISTS", { appId });
    this.name = "AppConflictError";
  }
}

export class AppDisabledError extends EconaraDomainError {
  constructor(appId: string) {
    super(`App '${appId}' is currently disabled.`, "ERR_APP_DISABLED", { appId });
    this.name = "AppDisabledError";
  }
}

export class UnauthorizedCapabilityError extends EconaraDomainError {
  constructor(appId: string, actionName: string) {
    super(
      `App '${appId}' is not authorized to invoke undeclared capability '${actionName}'.`,
      "ERR_CAPBAC_UNDECLARED_CAPABILITY",
      { appId, actionName }
    );
    this.name = "UnauthorizedCapabilityError";
  }
}

export class CapBACTokenError extends EconaraDomainError {
  constructor(message: string, code = "ERR_CAPBAC_TOKEN_INVALID", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "CapBACTokenError";
  }
}
