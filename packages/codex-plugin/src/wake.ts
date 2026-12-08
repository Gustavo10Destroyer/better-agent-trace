import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import {
  WakeDispatcher,
  wakeNotice,
  type AgentTraceHostRuntime,
  type AgentWakeCapabilities,
  type WakeAuditEntry,
  type WakeRequest,
} from "@agent-trace/sdk";
import {
  CodexAppServerClient,
  codexAppServerSocket,
  startCodexAppServerDaemon,
  type CodexTurnEvent,
} from "./app-server.js";
import type { CodexOptions } from "./options.js";

const execFileAsync = promisify(execFile);

export type CodexWakeTransportName = "codex_app_server" | "codex_exec_resume";

export interface CodexWakeTransport {
  readonly name: CodexWakeTransportName;
  connect(): Promise<void>;
  activeTurn(threadId: string): string | undefined;
  send(threadId: string, text: string, options?: { cwd?: string }): Promise<void>;
  onActivity(listener: (threadId: string, active: boolean) => void): () => void;
  close(): Promise<void>;
}

export interface CodexAppServerTransportOptions {
  binary: string;
  socketPath: string;
  /** Starts the managed daemon when the socket is not available. */
  autoStartDaemon?: boolean;
  env?: NodeJS.ProcessEnv;
  connectTimeoutMs?: number;
}

/** Wakes a thread through the shared Codex App Server control socket. */
export class CodexAppServerTransport implements CodexWakeTransport {
  readonly name = "codex_app_server" as const;
  readonly client: CodexAppServerClient;
  readonly #options: CodexAppServerTransportOptions;

  constructor(options: CodexAppServerTransportOptions) {
    this.#options = options;
    this.client = new CodexAppServerClient({
      socketPath: options.socketPath,
      ...(options.connectTimeoutMs ? { connectTimeoutMs: options.connectTimeoutMs } : {}),
    });
  }

  async connect(): Promise<void> {
    try {
      await this.client.connect();
      return;
    } catch (error) {
      if (!this.#options.autoStartDaemon) throw error;
    }
    const started = await startCodexAppServerDaemon(this.#options.binary, {
      ...(this.#options.env ? { env: this.#options.env } : {}),
    });
    if (!started) throw new Error("The Codex App Server daemon could not be started.");
    await this.client.connect();
  }

  activeTurn(threadId: string): string | undefined {
    return this.client.activeTurn(threadId);
  }

  async send(threadId: string, text: string, options: { cwd?: string } = {}): Promise<void> {
    await this.client.wake(threadId, text, options.cwd);
  }

  onActivity(listener: (threadId: string, active: boolean) => void): () => void {
    return this.client.onEvent((event: CodexTurnEvent) => listener(event.threadId, event.active));
  }

  close(): Promise<void> {
    return this.client.close();
  }
}

export interface CodexExecResumeTransportOptions {
  binary: string;
  env?: NodeJS.ProcessEnv;
  /** Time allowed for `codex --version` before declaring the transport unusable. */
  probeTimeoutMs?: number;
  /** Grace period that detects an immediate resume failure before reporting success. */
  startupGraceMs?: number;
}

/**
 * Fallback for Codex releases without a managed App Server. It starts a
 * one-shot `codex exec resume` process, which loads the persisted thread and
 * runs the compact wake notice as its next user turn.
 */
export class CodexExecResumeTransport implements CodexWakeTransport {
  readonly name = "codex_exec_resume" as const;
  readonly #options: CodexExecResumeTransportOptions;
  readonly #children = new Set<ChildProcess>();
  readonly #running = new Set<string>();

  constructor(options: CodexExecResumeTransportOptions) {
    this.#options = options;
  }

  async connect(): Promise<void> {
    try {
      await execFileAsync(this.#options.binary, ["--version"], {
        timeout: this.#options.probeTimeoutMs ?? 5_000,
        env: { ...process.env, ...this.#options.env },
      });
    } catch (error) {
      throw new Error(`Codex executable is not available: ${errorMessage(error)}`, { cause: error });
    }
  }

  activeTurn(): string | undefined {
    return undefined;
  }

  onActivity(): () => void {
    return () => {};
  }

  async send(threadId: string, text: string, options: { cwd?: string } = {}): Promise<void> {
    if (this.#running.has(threadId)) {
      throw new Error("A resumed Codex turn is already running for this thread.");
    }
    const child = spawn(this.#options.binary, ["exec", "resume", threadId, text, "--skip-git-repo-check"], {
      env: { ...process.env, ...this.#options.env, AGENT_TRACE_WAKE: "0" },
      stdio: ["ignore", "ignore", "pipe"],
      ...(options.cwd ? { cwd: options.cwd } : {}),
    });
    this.#children.add(child);
    this.#running.add(threadId);
    const cleanup = () => {
      this.#children.delete(child);
      this.#running.delete(threadId);
    };
    child.once("exit", cleanup);
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 8_000) stderr += chunk.toString();
    });

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const settle = (error?: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        };
        const timer = setTimeout(() => settle(), this.#options.startupGraceMs ?? 500);
        child.once("error", (error) => settle(error));
        child.once("exit", (code, signal) => {
          if (code === 0) settle();
          else settle(new Error(`codex exec resume exited with ${code ?? signal}: ${stderr.trim()}`));
        });
      });
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  async close(): Promise<void> {
    const children = [...this.#children];
    this.#children.clear();
    this.#running.clear();
    await Promise.all(
      children.map(
        (child) =>
          new Promise<void>((resolve) => {
            if (child.exitCode !== null || child.signalCode !== null) {
              resolve();
              return;
            }
            child.once("exit", () => resolve());
            child.kill("SIGTERM");
          }),
      ),
    );
  }
}

export interface CodexWakeObserve {
  threadId: string;
  sessionKey: string;
  workspacePaths: readonly string[];
  cwd?: string;
}

interface ThreadState {
  threadId: string;
  sessionKey: string;
  workspaceId?: string | undefined;
  sessionId?: string | undefined;
  cwd?: string | undefined;
  active: boolean;
  lastActivityAt: number;
}

export interface CodexWakeOptions {
  host: AgentTraceHostRuntime;
  options: CodexOptions;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  auditLimit?: number;
  /** Injected in tests; otherwise selected from the Codex release and options. */
  transport?: CodexWakeTransport;
  onError?: (error: unknown) => void;
}

export interface CodexWakeStatus {
  enabled: boolean;
  transport: "detecting" | "unavailable" | CodexWakeTransportName;
  workspaces: number;
  threads: number;
  activeThreads: number;
  error?: string;
  audit: readonly WakeAuditEntry[];
}

/**
 * Tracks Codex threads seen through MCP calls and delivers compact wakes to the
 * most recently active thread in each workspace. Capabilities stay pull-only
 * until a transport has connected successfully.
 */
export class CodexWakeCoordinator {
  readonly #threads = new Map<string, ThreadState>();
  readonly #dispatchers = new Map<string, WakeDispatcher>();
  readonly #starting = new Map<string, Promise<void>>();
  readonly #learning = new Map<string, Promise<void>>();
  readonly #audit: WakeAuditEntry[] = [];
  readonly #auditLimit: number;
  #transport: CodexWakeTransport | undefined;
  #transportStart: Promise<CodexWakeTransport> | undefined;
  #transportError: string | undefined;
  #disposeActivity: (() => void) | undefined;
  #stopped = false;

  constructor(readonly options: CodexWakeOptions) {
    this.#auditLimit = Math.max(1, options.auditLimit ?? 500);
  }

  /** Capability object reported by `context.status` once a transport is live. */
  capabilities(): AgentWakeCapabilities | null {
    const transport = this.#transport;
    if (!transport) return null;
    return {
      transport: transport.name,
      wakesIdleAgents: true,
      rateLimit: {
        perMinute: this.options.options.wakeRatePerMinute,
        pairCooldownMs: this.options.options.wakeCooldownMs,
      },
      contextAvailableOnDelivery: true,
    };
  }

  status(): CodexWakeStatus {
    return {
      enabled: true,
      transport: this.#transport?.name ?? (this.#transportError ? "unavailable" : "detecting"),
      workspaces: this.#dispatchers.size,
      threads: this.#threads.size,
      activeThreads: [...this.#threads.values()].filter((thread) => thread.active).length,
      ...(this.#transportError ? { error: this.#transportError } : {}),
      audit: this.#audit.slice(-50),
    };
  }

  /** Records a Codex MCP call and refreshes the thread's workspace binding. */
  async learn(input: CodexWakeObserve): Promise<void> {
    if (this.#stopped || !this.options.options.wake) return;
    const now = this.#now();
    let thread = this.#threads.get(input.threadId);
    if (!thread) {
      thread = {
        threadId: input.threadId,
        sessionKey: input.sessionKey,
        active: false,
        lastActivityAt: now,
      };
      this.#threads.set(input.threadId, thread);
    }
    thread.sessionKey = input.sessionKey;
    thread.lastActivityAt = now;
    if (input.cwd) thread.cwd = input.cwd;

    const running = this.#learning.get(input.threadId);
    if (running) return running;
    const learning = this.#learn(thread, input.workspacePaths)
      .catch((error: unknown) => {
        this.options.onError?.(error);
      })
      .finally(() => this.#learning.delete(input.threadId));
    this.#learning.set(input.threadId, learning);
    return learning;
  }

  async #learn(thread: ThreadState, workspacePaths: readonly string[]): Promise<void> {
    const scope = await this.options.host.read(thread.sessionKey, workspacePaths);
    thread.workspaceId = scope.workspaceId;
    thread.sessionId = scope.sessionId;
    await this.#ensureDispatcher(scope.workspaceId);
    await this.#ensureTransport();
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#disposeActivity?.();
    this.#disposeActivity = undefined;
    await Promise.all([...this.#dispatchers.values()].map((dispatcher) => dispatcher.stop()));
    this.#dispatchers.clear();
    this.#starting.clear();
    this.#learning.clear();
    this.#threads.clear();
    await this.#transport?.close().catch(() => {});
    this.#transport = undefined;
  }

  async #ensureTransport(): Promise<CodexWakeTransport> {
    if (this.#transport) return this.#transport;
    if (this.#transportStart) return this.#transportStart;
    const start = this.#selectTransport()
      .then((transport) => {
        if (this.#stopped) {
          void transport.close();
          throw new Error("The Codex wake coordinator stopped.");
        }
        this.#transport = transport;
        this.#transportError = undefined;
        this.#disposeActivity = transport.onActivity((threadId, active) => {
          const thread = this.#threads.get(threadId);
          if (!thread) return;
          thread.active = active;
          thread.lastActivityAt = this.#now();
        });
        return transport;
      })
      .catch((error: unknown) => {
        this.#transportError = errorMessage(error);
        throw error;
      })
      .finally(() => {
        this.#transportStart = undefined;
      });
    this.#transportStart = start;
    return start;
  }

  async #selectTransport(): Promise<CodexWakeTransport> {
    if (this.options.transport) {
      await this.options.transport.connect();
      return this.options.transport;
    }
    const { options } = this;
    if (options.options.wakeTransport === "exec") {
      return this.#openExec();
    }
    const explicitSocket = options.options.appServerSocket;
    const socketPath = explicitSocket ?? codexAppServerSocket(options.env);
    const transport = new CodexAppServerTransport({
      binary: options.options.codexBinary,
      socketPath,
      autoStartDaemon: !explicitSocket,
      ...(options.env ? { env: options.env } : {}),
    });
    try {
      await transport.connect();
      return transport;
    } catch (error) {
      await transport.close().catch(() => {});
      if (options.options.wakeTransport === "app_server") throw error;
    }
    return this.#openExec();
  }

  async #openExec(): Promise<CodexWakeTransport> {
    const transport = new CodexExecResumeTransport({
      binary: this.options.options.codexBinary,
      ...(this.options.env ? { env: this.options.env } : {}),
    });
    await transport.connect();
    return transport;
  }

  async #ensureDispatcher(workspaceId: string): Promise<void> {
    if (this.#dispatchers.has(workspaceId) || this.#stopped) return;
    const starting = this.#starting.get(workspaceId);
    if (starting) return starting;
    const start = this.#startDispatcher(workspaceId).finally(() => this.#starting.delete(workspaceId));
    this.#starting.set(workspaceId, start);
    return start;
  }

  async #startDispatcher(workspaceId: string): Promise<void> {
    const sdk = await this.options.host.sdk();
    const dispatcher = new WakeDispatcher({
      sdk,
      workspaceId,
      target: () => this.#targetFor(workspaceId),
      wake: (request) => this.#wake(request),
      attention: this.options.options.wakeAttention,
      cooldownMs: this.options.options.wakeCooldownMs,
      maxPerMinute: this.options.options.wakeRatePerMinute,
      maxDepth: this.options.options.wakeMaxDepth,
      ...(this.options.now ? { now: this.options.now } : {}),
      onAudit: (entry) => this.#record(entry),
      onError: (error) => {
        this.#dispatchers.delete(workspaceId);
        this.options.onError?.(error);
      },
    });
    try {
      await dispatcher.start();
      if (this.#stopped) {
        await dispatcher.stop();
        return;
      }
      this.#dispatchers.set(workspaceId, dispatcher);
    } catch (error) {
      await dispatcher.stop().catch(() => {});
      throw error;
    }
  }

  #targetFor(workspaceId: string) {
    const candidates = [...this.#threads.values()].filter((thread) => thread.workspaceId === workspaceId);
    if (!candidates.length) return undefined;
    candidates.sort((first, second) => {
      if (first.active !== second.active) return first.active ? -1 : 1;
      return second.lastActivityAt - first.lastActivityAt;
    });
    const target = candidates[0]!;
    return {
      sessionKey: target.threadId,
      ...(target.sessionId ? { sessionId: target.sessionId } : {}),
    };
  }

  async #wake(request: WakeRequest) {
    const thread = this.#threads.get(request.sessionKey);
    if (!thread) return "skipped" as const;
    const transport = await this.#ensureTransport();
    await transport.send(thread.threadId, wakeNotice(request.reason), {
      ...(thread.cwd ? { cwd: thread.cwd } : {}),
    });
    thread.active = true;
    thread.lastActivityAt = this.#now();
    return "delivered" as const;
  }

  #record(entry: WakeAuditEntry) {
    this.#audit.push(entry);
    if (this.#audit.length > this.#auditLimit) this.#audit.shift();
  }

  #now() {
    return this.options.now?.() ?? Date.now();
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
