import { apiErrorSchema, healthSchema } from "@agent-trace/contracts";
import type { ApiError, Health } from "@agent-trace/contracts";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly response?: ApiError,
  ) {
    super(response?.error.message ?? `Request failed with HTTP status ${status}.`);
    this.name = "ApiRequestError";
  }
}

export async function getHealth(baseUrl = "", signal?: AbortSignal): Promise<Health> {
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/v1/health`, signal ? { signal } : undefined);
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const parsed = apiErrorSchema.safeParse(body);
    throw new ApiRequestError(response.status, parsed.success ? parsed.data : undefined);
  }

  return healthSchema.parse(await response.json());
}
