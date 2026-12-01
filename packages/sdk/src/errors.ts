import { ApiRequestError } from "@agent-trace/client";
import type { Permission } from "@agent-trace/contracts";

export { ApiRequestError };

export class PermissionDeniedError extends Error {
  constructor(readonly permission: Permission) {
    super(`The current actor does not have the "${permission}" capability.`);
    this.name = "PermissionDeniedError";
  }
}

export function isAgentTraceError(error: unknown): error is ApiRequestError {
  return error instanceof ApiRequestError;
}

export function isConflict(error: unknown): error is ApiRequestError {
  return isAgentTraceError(error) && error.status === 409;
}

export function isUnauthorized(error: unknown): error is ApiRequestError {
  return isAgentTraceError(error) && error.status === 401;
}

export function isForbidden(error: unknown): error is ApiRequestError {
  return isAgentTraceError(error) && error.status === 403;
}

export function errorCode(error: unknown): string | undefined {
  return isAgentTraceError(error) ? error.response?.error.code : undefined;
}
