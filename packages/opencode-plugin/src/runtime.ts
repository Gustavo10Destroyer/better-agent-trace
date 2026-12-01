import { z } from "zod";
import { AgentTrace } from "@agent-trace/sdk";
import type { RequestOptions, WorkspaceScope } from "@agent-trace/sdk";
import type { Capabilities, Session } from "@agent-trace/contracts";
import { describeError, toolFailure } from "./errors.js";
import type { PluginOptions } from "./options.js";

export interface RuntimeStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  scan(options: {
    prefix: string;
    after?: string;
    limit?: number;
  }): Promise<{ entries: readonly { key: string; value: unknown }[]; next?: string }>;
}

const sessionBindingSchema = z.object({
  openCodeSessionId: z.string().min(1),
  workspaceId: z.string().min(1),
  sessionId: z.uuidv4(),
  actorId: z.uuidv4(),
  startedAt: z.string().min(1),
});

export type SessionBinding = z.infer<typeof sessionBindingSchema>;

export interface TraceScope {
  sdk: AgentTrace;
  workspaceId: string;
  sessionId: string | undefined;
  workspace: WorkspaceScope;
  options: RequestOptions;
}

const workspaceTtlMs = 30_000;

export class AgentTraceRuntime {
  #sdk: Promise<AgentTrace> | undefined;
  readonly #workspaces = new Map<string, { id: string; expiresAt: number }>();
  readonly #sessions = new Map<string, string>();
  readonly #sessionStarts = new Map<string, Promise<string>>();

  constructor(
    readonly options: PluginOptions,
    readonly storage: RuntimeStorage,
    readonly locationPath: string,
  ) {}

  async sdk(): Promise<AgentTrace> {
    if (!this.options.token) {
      throw toolFailure(
        "Agent Trace credential is not configured. Pass a token in the plugin options or set AGENT_TRACE_TOKEN to an agent or host credential.",
      );
    }
    if (!this.#sdk) {
      const connection = AgentTrace.connect({
        baseUrl: this.options.baseUrl,
        token: this.options.token,
      }).catch((error: unknown) => {
        this.#sdk = undefined;
        throw describeError(error, this.options.baseUrl);
      });
      this.#sdk = connection;
    }
    return this.#sdk;
  }

  async capabilities(): Promise<Capabilities> {
    return (await this.sdk()).ready();
  }

  async read(openCodeSessionId: string, workspaceId?: string): Promise<TraceScope> {
    const sdk = await this.sdk();
    const resolved = await this.workspace(workspaceId);
    const binding = await this.#readBinding(openCodeSessionId, resolved);
    const sessionId = binding?.sessionId;
    const workspace = sessionId ? sdk.workspace(resolved).session(sessionId) : sdk.workspace(resolved);
    return { sdk, workspaceId: resolved, sessionId, workspace, options: { sessionId } };
  }

  async write(openCodeSessionId: string, workspaceId?: string, explicitSessionId?: string): Promise<TraceScope> {
    const sdk = await this.sdk();
    const resolved = await this.workspace(workspaceId);
    const sessionId = await this.writeSession(openCodeSessionId, resolved, explicitSessionId);
    const workspace = sessionId ? sdk.workspace(resolved).session(sessionId) : sdk.workspace(resolved);
    return { sdk, workspaceId: resolved, sessionId, workspace, options: { sessionId } };
  }

  async workspace(override?: string): Promise<string> {
    if (override) return override;
    if (this.options.workspaceId) return this.options.workspaceId;

    const path = this.options.workspacePath ?? this.locationPath;
    const cached = this.#workspaces.get(path);
    if (cached && cached.expiresAt > Date.now()) return cached.id;

    const sdk = await this.sdk();
    try {
      const resolved = await sdk.workspaces.resolve(path);
      this.#workspaces.set(path, { id: resolved.workspace.id, expiresAt: Date.now() + workspaceTtlMs });
      return resolved.workspace.id;
    } catch (error) {
      if (error instanceof Error && "response" in error) {
        const response = (error as { response?: { error?: { code?: string } } }).response;
        if (response?.error?.code === "WORKSPACE_NOT_BOUND") {
          throw toolFailure(
            `No Agent Trace workspace is bound to ${path}. Create a workspace and bind this directory, or set workspaceId in the plugin options.`,
            { path, code: response.error.code },
          );
        }
      }
      throw describeError(error, this.options.baseUrl);
    }
  }

  async writeSession(
    openCodeSessionId: string,
    workspaceId: string,
    explicitSessionId?: string,
  ): Promise<string | undefined> {
    if (explicitSessionId) return explicitSessionId;
    if (!this.options.autoSession) return undefined;
    return this.#ensureSession(openCodeSessionId, workspaceId);
  }

  async currentSession(openCodeSessionId: string, workspaceId: string): Promise<SessionBinding | undefined> {
    return this.#readBinding(openCodeSessionId, workspaceId);
  }

  async endSession(openCodeSessionId: string, workspaceId: string, sessionId?: string): Promise<Session> {
    const sdk = await this.sdk();
    const binding = await this.#readBinding(openCodeSessionId, workspaceId);
    const target = sessionId ?? binding?.sessionId;
    if (!target) {
      throw toolFailure("This OpenCode session has no Agent Trace session to end.", { workspaceId });
    }
    const current = await sdk.sessions.get(workspaceId, target);
    const ended = current.endedAt ? current : await sdk.sessions.end(workspaceId, target, current.revision);
    await this.#clearBinding(openCodeSessionId, workspaceId);
    return ended;
  }

  /** Ends every Agent Trace session bound to an OpenCode session, ignoring unreachable servers. */
  async closeSessions(openCodeSessionId: string): Promise<void> {
    const prefix = this.#storagePrefix();
    let cursor: string | undefined;
    do {
      const page = await this.storage.scan({ prefix, ...(cursor ? { after: cursor } : {}), limit: 100 });
      for (const entry of page.entries) {
        const binding = sessionBindingSchema.safeParse(entry.value);
        if (!binding.success || binding.data.openCodeSessionId !== openCodeSessionId) continue;
        try {
          await this.endSession(openCodeSessionId, binding.data.workspaceId, binding.data.sessionId);
        } catch {
          await this.storage.remove(entry.key);
          this.#sessions.delete(this.#key(openCodeSessionId, binding.data.workspaceId));
        }
      }
      cursor = page.next;
    } while (cursor);
  }

  async forgetSessions(openCodeSessionId: string, workspaceId?: string): Promise<void> {
    const prefix = this.#storagePrefix();
    let cursor: string | undefined;
    do {
      const page = await this.storage.scan({ prefix, ...(cursor ? { after: cursor } : {}), limit: 100 });
      for (const entry of page.entries) {
        const binding = sessionBindingSchema.safeParse(entry.value);
        if (!binding.success || binding.data.openCodeSessionId !== openCodeSessionId) continue;
        if (workspaceId && binding.data.workspaceId !== workspaceId) continue;
        await this.storage.remove(entry.key);
        this.#sessions.delete(this.#key(openCodeSessionId, binding.data.workspaceId));
      }
      cursor = page.next;
    } while (cursor);
  }

  async #ensureSession(openCodeSessionId: string, workspaceId: string): Promise<string> {
    const key = this.#key(openCodeSessionId, workspaceId);
    const cached = this.#sessions.get(key);
    if (cached) return cached;
    const pending = this.#sessionStarts.get(key);
    if (pending) return pending;

    const start = this.#loadOrStart(openCodeSessionId, workspaceId)
      .then((session) => {
        this.#sessions.set(key, session.id);
        return session.id;
      })
      .finally(() => this.#sessionStarts.delete(key));
    this.#sessionStarts.set(key, start);
    return start;
  }

  async #loadOrStart(openCodeSessionId: string, workspaceId: string): Promise<Session> {
    const sdk = await this.sdk();
    const capabilities = await sdk.ready();
    const stored = await this.#readBinding(openCodeSessionId, workspaceId);
    if (stored && stored.actorId === capabilities.actor.id) {
      try {
        const existing = await sdk.sessions.get(workspaceId, stored.sessionId);
        if (!existing.endedAt && existing.actorId === capabilities.actor.id) return existing;
      } catch (error) {
        if (!isNotFound(error)) throw describeError(error, this.options.baseUrl);
      }
    }

    const created = await sdk.sessions.start(workspaceId);
    const binding: SessionBinding = {
      openCodeSessionId,
      workspaceId,
      sessionId: created.id,
      actorId: created.actorId,
      startedAt: created.startedAt,
    };
    await this.storage.set(this.#storageKey(openCodeSessionId, workspaceId), binding);
    return created;
  }

  async #readBinding(openCodeSessionId: string, workspaceId: string): Promise<SessionBinding | undefined> {
    const value = await this.storage.get(this.#storageKey(openCodeSessionId, workspaceId));
    const parsed = sessionBindingSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  }

  async #clearBinding(openCodeSessionId: string, workspaceId: string): Promise<void> {
    await this.storage.remove(this.#storageKey(openCodeSessionId, workspaceId));
    this.#sessions.delete(this.#key(openCodeSessionId, workspaceId));
  }

  #key(openCodeSessionId: string, workspaceId: string) {
    return `${workspaceId}:${openCodeSessionId}`;
  }

  #storagePrefix() {
    return "agent-trace/session/";
  }

  #storageKey(openCodeSessionId: string, workspaceId: string) {
    return `${this.#storagePrefix()}${workspaceId}/${openCodeSessionId}`;
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "status" in error && (error as { status?: unknown }).status === 404
  );
}
