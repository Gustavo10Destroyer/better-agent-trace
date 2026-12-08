import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { AgentTrace } from "../sdk.js";
import type { RequestOptions, WorkspaceScope } from "../sdk.js";
import type { Capabilities, ResourceLease, Session, TaskLease } from "@agent-trace/contracts";
import type { TaskLeaseMaintenance } from "../task-leases.js";
import type { ResourceLeaseMaintenance } from "../resource-leases.js";
import { describeError, toolFailure } from "./errors.js";
import type { AgentOptions } from "./options.js";
import type { AgentPresence } from "./presence.js";
import type { AgentCoordinationCapabilities } from "./instructions.js";
import { defaultAgentCoordinationCapabilities } from "./instructions.js";

export interface AgentSessionStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  scan(options: {
    prefix: string;
    after?: string;
    limit?: number;
  }): Promise<{ entries: readonly { key: string; value: unknown }[]; next?: string }>;
}

const currentSessionBindingSchema = z.object({
  sessionKey: z.string().min(1),
  workspaceId: z.string().min(1),
  sessionId: z.uuidv4(),
  actorId: z.uuidv4(),
  startedAt: z.string().min(1),
});
const sessionBindingSchema = z.union([
  currentSessionBindingSchema,
  currentSessionBindingSchema
    .omit({ sessionKey: true })
    .extend({ openCodeSessionId: z.string().min(1) })
    .transform(({ openCodeSessionId, ...binding }) => ({ ...binding, sessionKey: openCodeSessionId })),
]);

export type SessionBinding = z.infer<typeof sessionBindingSchema>;

export interface TraceScope {
  sdk: AgentTrace;
  workspaceId: string;
  sessionId: string | undefined;
  workspace: WorkspaceScope;
  options: RequestOptions;
}

const workspaceTtlMs = 30_000;
type Maintenance = {
  key: string;
  workspaceId: string;
  sessionId: string;
  tasks: TaskLeaseMaintenance;
  resources: ResourceLeaseMaintenance;
  trackedTasks: Map<string, TaskLease>;
};

/**
 * Host-neutral Agent Trace tool runtime. Agent hosts provide a stable session
 * key, a storage adapter and the directory used for workspace resolution.
 */
export class AgentTraceRuntime {
  #sdk: Promise<AgentTrace> | undefined;
  readonly #workspaces = new Map<string, { id: string; expiresAt: number }>();
  readonly #sessionStarts = new Map<string, Promise<string>>();
  readonly #leaseMaintenance = new Map<string, Maintenance>();

  constructor(
    readonly options: AgentOptions,
    readonly storage: AgentSessionStorage,
    readonly locationPath: string,
    readonly integrationName = "Agent",
    private readonly presence?: AgentPresence,
    private readonly coordination: () => AgentCoordinationCapabilities = () => defaultAgentCoordinationCapabilities,
  ) {}

  /** Adapter/version-specific delivery capabilities reported by context.status. */
  coordinationCapabilities(): AgentCoordinationCapabilities {
    return this.coordination();
  }

  async sdk(): Promise<AgentTrace> {
    if (!this.options.token) {
      throw toolFailure(
        "Agent Trace credential is not configured. Pass a token in the integration options or set AGENT_TRACE_TOKEN to an agent or host credential.",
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

  async read(sessionKey: string, workspaceId?: string): Promise<TraceScope> {
    const sdk = await this.sdk();
    const resolved = await this.workspace(workspaceId, sessionKey);
    const binding = await this.#readBinding(sessionKey, resolved);
    const sessionId = binding?.sessionId;
    const workspace = sessionId ? sdk.workspace(resolved).session(sessionId) : sdk.workspace(resolved);
    return { sdk, workspaceId: resolved, sessionId, workspace, options: { sessionId } };
  }

  async write(sessionKey: string, workspaceId?: string, explicitSessionId?: string): Promise<TraceScope> {
    const sdk = await this.sdk();
    const resolved = await this.workspace(workspaceId, sessionKey);
    const sessionId = await this.writeSession(sessionKey, resolved, explicitSessionId);
    const workspace = sessionId ? sdk.workspace(resolved).session(sessionId) : sdk.workspace(resolved);
    return { sdk, workspaceId: resolved, sessionId, workspace, options: { sessionId } };
  }

  async workspace(override?: string, sessionKey?: string): Promise<string> {
    const workspaceId = await this.#resolveWorkspace(override);
    if (sessionKey) this.presence?.join(workspaceId, sessionKey, () => this.sdk());
    return workspaceId;
  }

  async #resolveWorkspace(override?: string): Promise<string> {
    if (override) return override;
    if (this.options.workspaceId) return this.options.workspaceId;

    const path = this.options.workspacePath ?? this.locationPath;
    const cached = this.#workspaces.get(path);
    if (cached && cached.expiresAt > Date.now()) return cached.id;

    try {
      const resolved = await this.resolveDirectory(path);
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

  async canonicalDirectory(path: string) {
    return this.options.executionHostId && isAbsolute(path) ? realpath(path).catch(() => path) : path;
  }

  async resolveDirectory(path = this.options.workspacePath ?? this.locationPath, signal?: AbortSignal) {
    const sdk = await this.sdk();
    return sdk.workspaces.resolve(await this.canonicalDirectory(path), {
      hostId: this.options.executionHostId,
      signal,
    });
  }

  async writeSession(sessionKey: string, workspaceId: string, explicitSessionId?: string): Promise<string | undefined> {
    if (explicitSessionId) return explicitSessionId;
    if (!this.options.autoSession) return undefined;
    return this.#ensureSession(sessionKey, workspaceId);
  }

  async currentSession(sessionKey: string, workspaceId: string): Promise<SessionBinding | undefined> {
    return this.#readBinding(sessionKey, workspaceId);
  }

  async #maintenance(sessionKey: string, workspaceId: string, sessionId: string) {
    const sdk = await this.sdk();
    const index = this.#key(sessionKey, workspaceId);
    const existing = this.#leaseMaintenance.get(index);
    if (existing?.sessionId === sessionId) return existing;
    this.closeLeaseMaintenance(sessionKey, workspaceId);
    const trackedTasks = new Map<string, TaskLease>();
    const maintainers = {
      key: sessionKey,
      workspaceId,
      sessionId,
      trackedTasks,
      tasks: sdk.tasks.maintain({
        onLost: ({ cardId, lease }) => {
          if (trackedTasks.get(cardId)?.id === lease.id) trackedTasks.delete(cardId);
        },
      }),
      resources: sdk.resources.maintain(),
    };
    this.#leaseMaintenance.set(index, maintainers);
    return maintainers;
  }

  async trackTaskLease(sessionKey: string, workspaceId: string, cardId: string, lease: TaskLease) {
    if ((await this.currentSession(sessionKey, workspaceId))?.sessionId !== lease.sessionId) return;
    const maintenance = await this.#maintenance(sessionKey, workspaceId, lease.sessionId);
    maintenance.trackedTasks.set(cardId, lease);
    maintenance.tasks.track({ workspaceId, cardId, lease });
  }

  forgetTaskLease(sessionKey: string, workspaceId: string, cardId: string, leaseId: string) {
    const maintenance = this.#leaseMaintenance.get(this.#key(sessionKey, workspaceId));
    const lease = maintenance?.trackedTasks.get(cardId);
    if (!maintenance || lease?.id !== leaseId) return;
    maintenance.tasks.forget({ workspaceId, cardId, lease });
    maintenance.trackedTasks.delete(cardId);
  }

  async trackResourceLease(
    sessionKey: string,
    workspaceId: string,
    lease: ResourceLease & { sessionId: string | null },
  ) {
    if (!lease.sessionId || (await this.currentSession(sessionKey, workspaceId))?.sessionId !== lease.sessionId) return;
    const maintenance = await this.#maintenance(sessionKey, workspaceId, lease.sessionId);
    maintenance.resources.track({ workspaceId, lease });
  }

  forgetResourceLease(sessionKey: string, workspaceId: string, lease: ResourceLease) {
    this.#leaseMaintenance.get(this.#key(sessionKey, workspaceId))?.resources.forget({ workspaceId, lease });
  }

  closeLeaseMaintenance(sessionKey: string, workspaceId?: string) {
    for (const [index, maintenance] of this.#leaseMaintenance) {
      if (maintenance.key !== sessionKey || (workspaceId && maintenance.workspaceId !== workspaceId)) continue;
      maintenance.tasks.close();
      maintenance.resources.close();
      this.#leaseMaintenance.delete(index);
    }
  }

  async restoreCoordinationLeases(sessionKey: string, workspaceId: string, sessionId: string, signal?: AbortSignal) {
    const sdk = await this.sdk();
    const actorId = (await sdk.ready()).actor.id;
    await Promise.all([
      (async () => {
        let cursor: string | undefined;
        do {
          const page = await sdk.tasks.list(workspaceId, { actorId, cursor, limit: 50 }, { signal });
          for (const task of page.items) {
            if (task.lease?.sessionId === sessionId)
              await this.trackTaskLease(sessionKey, workspaceId, task.cardId, task.lease);
          }
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
      })(),
      (async () => {
        let cursor: string | undefined;
        do {
          const page = await sdk.resources.list(workspaceId, { actorId, sessionId, cursor, limit: 50 }, { signal });
          for (const lease of page.items) await this.trackResourceLease(sessionKey, workspaceId, lease);
          cursor = page.nextCursor ?? undefined;
        } while (cursor);
      })(),
    ]);
  }

  async attachSession(sessionKey: string, workspaceId: string, sessionId: string): Promise<Session> {
    const sdk = await this.sdk();
    const session = await sdk.sessions.get(workspaceId, sessionId);
    if (session.actorId !== (await sdk.ready()).actor.id) {
      throw toolFailure("Only the session owner may use it.", { status: 403, code: "SESSION_OWNER_REQUIRED" });
    }
    if ((session.hostId ?? undefined) !== this.options.executionHostId) {
      throw toolFailure("The session belongs to a different execution host.", {
        status: 409,
        code: "SESSION_HOST_MISMATCH",
      });
    }
    if (session.state === "ended") {
      throw toolFailure("The session has already ended.", { status: 409, code: "SESSION_ENDED" });
    }
    await this.#sessionStarts.get(this.#key(sessionKey, workspaceId));
    await this.#saveBinding(sessionKey, session);
    return session;
  }

  async endSession(sessionKey: string, workspaceId: string, sessionId?: string): Promise<Session> {
    const sdk = await this.sdk();
    const binding = await this.#readBinding(sessionKey, workspaceId);
    const target = sessionId ?? binding?.sessionId;
    if (!target) {
      throw toolFailure(`This ${this.integrationName} session has no Agent Trace session to end.`, { workspaceId });
    }
    const current = await sdk.sessions.get(workspaceId, target);
    const ended = current.endedAt ? current : await sdk.sessions.end(workspaceId, target, current.revision);
    if (binding?.sessionId === target) {
      this.closeLeaseMaintenance(sessionKey, workspaceId);
      this.presence?.leave(workspaceId, sessionKey);
      await this.#clearBinding(sessionKey, workspaceId);
    }
    return ended;
  }

  /** Ends every Agent Trace session bound to a host session, ignoring unreachable servers. */
  async closeSessions(sessionKey: string): Promise<void> {
    const prefix = this.#storagePrefix();
    let cursor: string | undefined;
    do {
      const page = await this.storage.scan({ prefix, ...(cursor ? { after: cursor } : {}), limit: 100 });
      for (const entry of page.entries) {
        const binding = sessionBindingSchema.safeParse(entry.value);
        if (!binding.success || binding.data.sessionKey !== sessionKey) continue;
        try {
          await this.endSession(sessionKey, binding.data.workspaceId, binding.data.sessionId);
        } catch {
          await this.storage.remove(entry.key);
        }
      }
      cursor = page.next;
    } while (cursor);
  }

  async forgetSessions(sessionKey: string, workspaceId?: string): Promise<void> {
    this.closeLeaseMaintenance(sessionKey, workspaceId);
    const prefix = this.#storagePrefix();
    let cursor: string | undefined;
    do {
      const page = await this.storage.scan({ prefix, ...(cursor ? { after: cursor } : {}), limit: 100 });
      for (const entry of page.entries) {
        const binding = sessionBindingSchema.safeParse(entry.value);
        if (!binding.success || binding.data.sessionKey !== sessionKey) continue;
        if (workspaceId && binding.data.workspaceId !== workspaceId) continue;
        await this.storage.remove(entry.key);
      }
      cursor = page.next;
    } while (cursor);
  }

  async #ensureSession(sessionKey: string, workspaceId: string): Promise<string> {
    const key = this.#key(sessionKey, workspaceId);
    const pending = this.#sessionStarts.get(key);
    if (pending) return pending;

    const start = this.#loadOrStart(sessionKey, workspaceId)
      .then((session) => session.id)
      .finally(() => this.#sessionStarts.delete(key));
    this.#sessionStarts.set(key, start);
    return start;
  }

  async #loadOrStart(sessionKey: string, workspaceId: string): Promise<Session> {
    const sdk = await this.sdk();
    const capabilities = await sdk.ready();
    const stored = await this.#readBinding(sessionKey, workspaceId);
    if (stored && stored.actorId === capabilities.actor.id) {
      try {
        const existing = await sdk.sessions.get(workspaceId, stored.sessionId);
        if (
          !existing.endedAt &&
          existing.actorId === capabilities.actor.id &&
          (existing.hostId ?? undefined) === this.options.executionHostId
        ) {
          return existing;
        }
      } catch (error) {
        if (!isNotFound(error)) throw describeError(error, this.options.baseUrl);
      }
    }

    const created = await sdk.sessions.start(workspaceId, { hostId: this.options.executionHostId });
    await this.#saveBinding(sessionKey, created);
    return created;
  }

  async #saveBinding(sessionKey: string, session: Session): Promise<void> {
    const binding: SessionBinding = {
      sessionKey,
      workspaceId: session.workspaceId,
      sessionId: session.id,
      actorId: session.actorId,
      startedAt: session.startedAt,
    };
    await this.storage.set(this.#storageKey(sessionKey, session.workspaceId), binding);
  }

  async #readBinding(sessionKey: string, workspaceId: string): Promise<SessionBinding | undefined> {
    const value = await this.storage.get(this.#storageKey(sessionKey, workspaceId));
    const parsed = sessionBindingSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  }

  async #clearBinding(sessionKey: string, workspaceId: string): Promise<void> {
    await this.storage.remove(this.#storageKey(sessionKey, workspaceId));
  }

  #key(sessionKey: string, workspaceId: string) {
    return `${workspaceId}:${sessionKey}`;
  }

  #storagePrefix() {
    return "agent-trace/session/";
  }

  #storageKey(sessionKey: string, workspaceId: string) {
    return `${this.#storagePrefix()}${workspaceId}/${sessionKey}`;
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "status" in error && (error as { status?: unknown }).status === 404
  );
}
