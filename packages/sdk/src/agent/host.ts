import { setTimeout as delay } from "node:timers/promises";
import { AgentTraceToolError, describeError, toolFailure } from "./errors.js";
import { executeTool, type ToolOutput } from "./execute.js";
import type { AgentCoordinationCapabilities } from "./instructions.js";
import type { AgentOptions } from "./options.js";
import { WorkspacePresence } from "./presence.js";
import { AgentTraceRuntime, type AgentSessionStorage, type TraceScope } from "./runtime.js";
import type { AnyToolDefinition } from "./tools/shared.js";

/** Host-neutral call context supplied by an agent adapter for a single tool call. */
export interface AgentToolCall {
  /** Stable key for the host agent session. */
  sessionKey: string;
  /** Directories to resolve through Agent Trace bindings, in priority order. */
  workspacePaths?: readonly string[];
  signal: AbortSignal;
  progress?: (metadata: Record<string, unknown>) => Promise<void>;
}

export interface AgentHostRuntimeOptions {
  options: AgentOptions;
  storage: AgentSessionStorage;
  integrationName: string;
  /** Directory used when the call and options do not provide another path. */
  locationPath: string;
  /** Adapter/version-specific delivery capabilities reported by context.status. */
  coordination?: () => AgentCoordinationCapabilities;
}

function isWorkspaceNotBound(error: unknown): boolean {
  return error instanceof AgentTraceToolError && error.metadata?.code === "WORKSPACE_NOT_BOUND";
}

function unique(values: readonly (string | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

type HostSession = { calls: Set<Promise<ToolOutput>>; closing?: Promise<void> };
const locationPresence = Symbol("locationPresence");

/**
 * Coordinates host sessions and workspace resolution around the shared tools.
 * Adapters only translate their host's call metadata into an AgentToolCall.
 */
export class AgentTraceHostRuntime {
  readonly #runtimes = new Map<string, AgentTraceRuntime>();
  readonly #sessions = new Map<string, HostSession>();
  readonly #presence: WorkspacePresence;
  readonly #lifetime = new AbortController();
  #locationPresenceStarted = false;
  #shutdown: Promise<void> | undefined;

  constructor(readonly options: AgentHostRuntimeOptions) {
    this.#presence = new WorkspacePresence(options.options.executionHostId);
    this.startLocationPresence();
  }

  /** Keeps the configured location online independently of agent calls and work sessions. */
  startLocationPresence(): void {
    if (this.#locationPresenceStarted || !this.options.options.token) return;
    this.#locationPresenceStarted = true;
    void this.#connectLocation().catch(() => {});
  }

  async #connectLocation(): Promise<void> {
    const runtime = this.#runtimeFor(this.options.locationPath);
    const { signal } = this.#lifetime;
    let retryMs = 250;
    while (!signal.aborted) {
      try {
        const sdk = await runtime.sdk();
        if (sdk.actor?.type !== "agent" || signal.aborted) return;
        const workspaceId = await runtime.workspace();
        if (!signal.aborted) this.#presence.join(workspaceId, locationPresence, () => Promise.resolve(sdk));
        return;
      } catch (error) {
        const status = error instanceof AgentTraceToolError ? Number(error.metadata?.status) : 0;
        if (isWorkspaceNotBound(error) || (status >= 400 && status < 500 && status !== 408 && status !== 429)) return;
      }
      await delay(retryMs, undefined, { signal });
      retryMs = Math.min(retryMs * 2, 5_000);
    }
  }

  async execute(tool: AnyToolDefinition, input: unknown, call: AgentToolCall): Promise<ToolOutput> {
    const session = this.#sessions.get(call.sessionKey) ?? { calls: new Set<Promise<ToolOutput>>() };
    if (this.#shutdown || session.closing) throw toolFailure("The Agent Trace integration session is closing.");
    this.#sessions.set(call.sessionKey, session);
    const execution = this.#execute(tool, input, call);
    session.calls.add(execution);
    try {
      return await execution;
    } finally {
      session.calls.delete(execution);
    }
  }

  async #execute(tool: AnyToolDefinition, input: unknown, call: AgentToolCall): Promise<ToolOutput> {
    const candidates = this.#candidates(call.workspacePaths);

    let lastError: unknown;
    for (const path of candidates) {
      try {
        return await executeTool(
          tool,
          input,
          {
            runtime: this.#runtimeFor(path),
            sessionKey: call.sessionKey,
            signal: call.signal,
            progress: call.progress ?? (async () => {}),
          },
          this.options.options.baseUrl,
        );
      } catch (error) {
        lastError = error;
        if (!isWorkspaceNotBound(error)) break;
      }
    }

    throw describeError(lastError, this.options.options.baseUrl);
  }

  /** Resolves the Agent Trace workspace and session behind a host session key. */
  async read(sessionKey: string, workspacePaths: readonly string[] = []): Promise<TraceScope> {
    let lastError: unknown;
    for (const path of this.#candidates(workspacePaths)) {
      try {
        return await this.#runtimeFor(path).read(sessionKey);
      } catch (error) {
        lastError = error;
        if (!isWorkspaceNotBound(error)) break;
      }
    }
    throw describeError(lastError, this.options.options.baseUrl);
  }

  /** Shares the host's authenticated SDK client for coordination subscriptions. */
  async sdk(path = this.options.locationPath): Promise<Awaited<ReturnType<AgentTraceRuntime["sdk"]>>> {
    return this.#runtimeFor(path).sdk();
  }

  /** Resolves the configured or location-bound workspace without creating a session. */
  workspace(path = this.options.locationPath): Promise<string> {
    return this.#runtimeFor(path).workspace();
  }

  #candidates(workspacePaths: readonly string[] = []): string[] {
    return unique([this.options.options.workspacePath, ...workspacePaths, this.options.locationPath]);
  }

  closeSession(sessionKey: string): Promise<void> {
    return this.#closeSession(sessionKey, true);
  }

  async #closeSession(sessionKey: string, endSession: boolean): Promise<void> {
    const session = this.#sessions.get(sessionKey) ?? { calls: new Set<Promise<ToolOutput>>() };
    if (session.closing) return session.closing;
    this.#sessions.set(sessionKey, session);
    this.#presence.release(sessionKey);
    session.closing = (async () => {
      await Promise.allSettled(session.calls);
      for (const runtime of this.#runtimes.values()) runtime.closeLeaseMaintenance(sessionKey);
      if (endSession) await this.#runtimeFor(this.options.locationPath).closeSessions(sessionKey);
    })();
    try {
      await session.closing;
    } finally {
      this.#sessions.delete(sessionKey);
    }
  }

  /** Releases connections and optionally ends the observed host's durable work sessions. */
  close({ endSessions = true } = {}): Promise<void> {
    this.#lifetime.abort();
    this.#presence.release(locationPresence);
    return (this.#shutdown ??= Promise.allSettled(
      [...this.#sessions.keys()].map((sessionKey) => this.#closeSession(sessionKey, endSessions)),
    ).then(() => undefined));
  }

  #runtimeFor(path: string): AgentTraceRuntime {
    let runtime = this.#runtimes.get(path);
    if (!runtime) {
      runtime = new AgentTraceRuntime(
        this.options.options,
        this.options.storage,
        path,
        this.options.integrationName,
        {
          join: (workspaceId, sessionKey, connect) => {
            const session = this.#sessions.get(sessionKey);
            if (session && !session.closing && !this.#shutdown) this.#presence.join(workspaceId, sessionKey, connect);
          },
          leave: (workspaceId, sessionKey) => this.#presence.leave(workspaceId, sessionKey),
        },
        this.options.coordination,
      );
      this.#runtimes.set(path, runtime);
    }
    return runtime;
  }
}
