import { AgentTraceToolError, describeError } from "./errors.js";
import { executeTool, type ToolOutput } from "./execute.js";
import type { AgentOptions } from "./options.js";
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

/**
 * Coordinates host sessions and workspace resolution around the shared tools.
 * Adapters only translate their host's call metadata into an AgentToolCall.
 */
export class AgentTraceHostRuntime {
  readonly #runtimes = new Map<string, AgentTraceRuntime>();
  readonly #observedSessions = new Set<string>();

  constructor(readonly options: AgentHostRuntimeOptions) {}

  async execute(tool: AnyToolDefinition, input: unknown, call: AgentToolCall): Promise<ToolOutput> {
    this.#observedSessions.add(call.sessionKey);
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
    const runtime = this.#firstRuntime();
    if (runtime) await runtime.closeSessions(sessionKey);
    this.#observedSessions.delete(sessionKey);
  }

  /** Ends every observed host session, ignoring an unreachable Agent Trace server. */
  async close(): Promise<void> {
    const runtime = this.#firstRuntime();
    if (!runtime) return;
    for (const sessionKey of [...this.#observedSessions]) {
      try {
        await runtime.closeSessions(sessionKey);
      } catch {
        // Shutting down must not block on an unreachable Agent Trace server.
      }
    }
    this.#observedSessions.clear();
  }

  #firstRuntime(): AgentTraceRuntime | undefined {
    return this.#runtimes.values().next().value;
  }

  #runtimeFor(path: string): AgentTraceRuntime {
    let runtime = this.#runtimes.get(path);
    if (!runtime) {
      runtime = new AgentTraceRuntime(this.options.options, this.options.storage, path, this.options.integrationName);
      this.#runtimes.set(path, runtime);
    }
    return runtime;
  }
}
