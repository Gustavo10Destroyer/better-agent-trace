import { AgentTraceToolError, describeError, toolFailure } from "./errors.js";
import { executeTool, type ToolOutput } from "./execute.js";
import type { AgentOptions } from "./options.js";
import { WorkspacePresence } from "./presence.js";
import { AgentTraceRuntime, type AgentSessionStorage } from "./runtime.js";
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
}

function isWorkspaceNotBound(error: unknown): boolean {
  return error instanceof AgentTraceToolError && error.metadata?.code === "WORKSPACE_NOT_BOUND";
}

function unique(values: readonly (string | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

type HostSession = { calls: Set<Promise<ToolOutput>>; closing?: Promise<void> };

/**
 * Coordinates host sessions and workspace resolution around the shared tools.
 * Adapters only translate their host's call metadata into an AgentToolCall.
 */
export class AgentTraceHostRuntime {
  readonly #runtimes = new Map<string, AgentTraceRuntime>();
  readonly #sessions = new Map<string, HostSession>();
  readonly #presence = new WorkspacePresence();
  #shutdown: Promise<void> | undefined;

  constructor(readonly options: AgentHostRuntimeOptions) {}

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
    const candidates = unique([
      this.options.options.workspacePath,
      ...(call.workspacePaths ?? []),
      this.options.locationPath,
    ]);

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

  async closeSession(sessionKey: string): Promise<void> {
    const session = this.#sessions.get(sessionKey) ?? { calls: new Set<Promise<ToolOutput>>() };
    if (session.closing) return session.closing;
    this.#sessions.set(sessionKey, session);
    this.#presence.leaveSession(sessionKey);
    session.closing = (async () => {
      await Promise.allSettled(session.calls);
      await this.#firstRuntime()?.closeSessions(sessionKey);
    })();
    try {
      await session.closing;
    } finally {
      this.#sessions.delete(sessionKey);
    }
  }

  /** Ends every observed host session, ignoring an unreachable Agent Trace server. */
  close(): Promise<void> {
    return (this.#shutdown ??= Promise.allSettled(
      [...this.#sessions.keys()].map((sessionKey) => this.closeSession(sessionKey)),
    ).then(() => undefined));
  }

  #firstRuntime(): AgentTraceRuntime | undefined {
    return this.#runtimes.values().next().value;
  }

  #runtimeFor(path: string): AgentTraceRuntime {
    let runtime = this.#runtimes.get(path);
    if (!runtime) {
      runtime = new AgentTraceRuntime(this.options.options, this.options.storage, path, this.options.integrationName, {
        join: (workspaceId, sessionKey, connect) => {
          const session = this.#sessions.get(sessionKey);
          if (session && !session.closing && !this.#shutdown) this.#presence.join(workspaceId, sessionKey, connect);
        },
        leave: (workspaceId, sessionKey) => this.#presence.leave(workspaceId, sessionKey),
      });
      this.#runtimes.set(path, runtime);
    }
    return runtime;
  }
}
