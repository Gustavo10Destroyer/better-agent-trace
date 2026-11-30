import {
  actorPageSchema,
  actorSchema,
  agentRegistrationSchema,
  apiErrorSchema,
  bindingPageSchema,
  browserLogoutSchema,
  directoryBindingSchema,
  healthSchema,
  resolvedWorkspaceSchema,
  sessionPageSchema,
  sessionSchema,
  workspacePageSchema,
  workspaceSchema,
} from "@agent-trace/contracts";
import type {
  ApiError,
  CreateWorkspace,
  EditActor,
  EditWorkspace,
  PageQuery,
  RegisterAgent,
  SessionPageQuery,
  WorkspacePageQuery,
} from "@agent-trace/contracts";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly response?: ApiError,
  ) {
    super(response?.error.message ?? `Request failed with HTTP status ${status}.`);
    this.name = "ApiRequestError";
  }
}

type RequestOptions = {
  method?: "POST" | "PATCH";
  body?: unknown;
  query?: object;
  key?: string | undefined;
  signal?: AbortSignal | undefined;
};

export class AgentTraceClient {
  private readonly apiRoot: string;

  constructor(
    baseUrl = "",
    private readonly token?: string,
  ) {
    this.apiRoot = `${baseUrl.replace(/\/$/, "")}/api/v1`;
  }

  private async request<T>(path: string, decoder: { parse: (value: unknown) => T }, options: RequestOptions = {}) {
    const { method = "GET", signal, body, key, query } = options;
    const headers = new Headers({ Accept: "application/json" });
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    if (key) headers.set("Idempotency-Key", key);
    if (body !== undefined) headers.set("Content-Type", "application/json");

    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) params.set(name, String(value));
    }

    const response = await fetch(`${this.apiRoot}${path}${params.size ? `?${params}` : ""}`, {
      method,
      headers,
      ...(signal ? { signal } : {}),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => undefined);
      const error = apiErrorSchema.safeParse(payload);
      throw new ApiRequestError(response.status, error.success ? error.data : undefined);
    }
    return decoder.parse(await response.json());
  }

  health(signal?: AbortSignal) {
    return this.request("/health", healthSchema, { signal });
  }

  me(signal?: AbortSignal) {
    return this.request("/actors/me", actorSchema, { signal });
  }

  signIn(token: string) {
    return this.request("/auth/host", actorSchema, { method: "POST", body: { token } });
  }

  signOut() {
    return this.request("/auth/logout", browserLogoutSchema, { method: "POST" });
  }

  actors(query: PageQuery = {}, signal?: AbortSignal) {
    return this.request("/actors", actorPageSchema, { query, signal });
  }

  actor(actorId: string, signal?: AbortSignal) {
    return this.request(`/actors/${encodeURIComponent(actorId)}`, actorSchema, { signal });
  }

  registerAgent(input: RegisterAgent) {
    return this.request("/actors", agentRegistrationSchema, { method: "POST", body: input });
  }

  rotateAgentCredential() {
    return this.request("/actors/me/credential", agentRegistrationSchema, { method: "POST" });
  }

  editActor(input: EditActor) {
    return this.request("/actors/me", actorSchema, { method: "PATCH", body: input });
  }

  workspaces(query: WorkspacePageQuery = {}, signal?: AbortSignal) {
    return this.request("/workspaces", workspacePageSchema, { query, signal });
  }

  workspace(workspaceId: string, signal?: AbortSignal) {
    return this.request(workspacePath(workspaceId), workspaceSchema, { signal });
  }

  createWorkspace(input: CreateWorkspace, key?: string) {
    return this.request("/workspaces", workspaceSchema, { method: "POST", body: input, key });
  }

  editWorkspace(workspaceId: string, input: EditWorkspace) {
    return this.request(workspacePath(workspaceId), workspaceSchema, { method: "PATCH", body: input });
  }

  setWorkspaceArchived(workspaceId: string, revision: number, archive: boolean) {
    const path = `${workspacePath(workspaceId)}/${archive ? "archive" : "restore"}`;
    return this.request(path, workspaceSchema, { method: "POST", body: { revision } });
  }

  resolveWorkspace(path: string) {
    return this.request("/workspaces/resolve", resolvedWorkspaceSchema, { method: "POST", body: { path } });
  }

  bindings(workspaceId: string, query: PageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/bindings`, bindingPageSchema, { query, signal });
  }

  binding(workspaceId: string, bindingId: string, signal?: AbortSignal) {
    return this.request(bindingPath(workspaceId, bindingId), directoryBindingSchema, { signal });
  }

  createBinding(workspaceId: string, path: string, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/bindings`, directoryBindingSchema, {
      method: "POST",
      body: { path },
      key,
    });
  }

  setBindingArchived(workspaceId: string, bindingId: string, revision: number, archive: boolean) {
    const path = `${bindingPath(workspaceId, bindingId)}/${archive ? "archive" : "restore"}`;
    return this.request(path, directoryBindingSchema, { method: "POST", body: { revision } });
  }

  sessions(workspaceId: string, query: SessionPageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/sessions`, sessionPageSchema, { query, signal });
  }

  session(workspaceId: string, sessionId: string, signal?: AbortSignal) {
    return this.request(sessionPath(workspaceId, sessionId), sessionSchema, { signal });
  }

  startSession(workspaceId: string, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/sessions`, sessionSchema, { method: "POST", body: {}, key });
  }

  endSession(workspaceId: string, sessionId: string, revision: number) {
    return this.request(`${sessionPath(workspaceId, sessionId)}/end`, sessionSchema, {
      method: "POST",
      body: { revision },
    });
  }
}

function workspacePath(id: string) {
  return `/workspaces/${encodeURIComponent(id)}`;
}

function bindingPath(workspaceId: string, bindingId: string) {
  return `${workspacePath(workspaceId)}/bindings/${encodeURIComponent(bindingId)}`;
}

function sessionPath(workspaceId: string, sessionId: string) {
  return `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`;
}

export function getHealth(baseUrl = "", signal?: AbortSignal) {
  return new AgentTraceClient(baseUrl).health(signal);
}
