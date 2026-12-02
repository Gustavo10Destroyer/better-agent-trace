import { PermissionDeniedError } from "../errors.js";

/** A domain failure translated for an agent host's tool error channel. */
export class AgentTraceToolError extends Error {
  constructor(
    message: string,
    readonly metadata?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AgentTraceToolError";
  }
}

export function toolFailure(message: string, metadata?: Record<string, unknown>): AgentTraceToolError {
  return new AgentTraceToolError(message, metadata);
}

interface ApiErrorShape {
  status: number;
  message?: string;
  response?: {
    error?: {
      code?: string;
      message?: string;
    };
  };
}

function apiError(error: unknown): ApiErrorShape | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const status = (error as { status?: unknown }).status;
  if (typeof status !== "number") return undefined;
  return error as ApiErrorShape;
}

function permissionDenied(error: unknown): string | undefined {
  if (error instanceof PermissionDeniedError) return error.permission;
  if (typeof error !== "object" || error === null) return undefined;
  if ((error as { name?: unknown }).name !== "PermissionDeniedError") return undefined;
  const permission = (error as { permission?: unknown }).permission;
  return typeof permission === "string" ? permission : undefined;
}

export function describeError(error: unknown, baseUrl: string): AgentTraceToolError {
  if (error instanceof AgentTraceToolError) return error;

  const permission = permissionDenied(error);
  if (permission) {
    return toolFailure(
      `The Agent Trace actor lacks the "${permission}" capability. Only the Host can perform that action.`,
      { permission },
    );
  }

  const api = apiError(error);
  if (api) {
    const code = api.response?.error?.code;
    const detail = api.response?.error?.message ?? api.message ?? `Request failed with HTTP status ${api.status}.`;
    if (api.status === 401) {
      return toolFailure("Agent Trace rejected the credential. Check the configured token or AGENT_TRACE_TOKEN.", {
        status: api.status,
        ...(code ? { code } : {}),
      });
    }
    if (api.status === 403) {
      return toolFailure(`${detail} This action needs a Host credential or another capability.`, {
        status: api.status,
        ...(code ? { code } : {}),
      });
    }
    if (api.status === 404) {
      return toolFailure(
        `${detail} Check the resource id, the workspace scope and whether the resource was archived.`,
        { status: api.status, ...(code ? { code } : {}) },
      );
    }
    if (api.status === 409) {
      return toolFailure(`${detail} Read the resource again and retry with its current revision.`, {
        status: api.status,
        ...(code ? { code } : {}),
      });
    }
    return toolFailure(detail, { status: api.status, ...(code ? { code } : {}) });
  }

  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND/i.test(message)) {
    return toolFailure(`Agent Trace is not reachable at ${baseUrl}. Start the local server and try again.`, {
      cause: message,
    });
  }
  return toolFailure(message);
}
