import { homedir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

export const clientInfo = { name: "agent-trace", version: "0.2.0" } as const;

export interface CodexAppServerOptions {
  /** Unix socket exposed by `codex app-server --listen unix://`. */
  socketPath: string;
  clientName?: string;
  clientVersion?: string;
  /** Time allowed for the WebSocket handshake and initialize exchange. */
  connectTimeoutMs?: number;
  /** Time allowed for one JSON-RPC request. */
  requestTimeoutMs?: number;
}

export interface CodexTurnEvent {
  type: "turn_started" | "turn_completed" | "status_changed";
  threadId: string;
  turnId?: string;
  active: boolean;
}

interface JsonRpcResponse {
  id: number;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Default control socket used by a managed Codex App Server daemon. */
export function codexAppServerSocket(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CODEX_HOME ?? join(homedir(), ".codex"), "app-server-control", "app-server-control.sock");
}

/**
 * Thin JSON-RPC client for the Codex App Server control socket. The control
 * socket is a WebSocket endpoint on a Unix domain socket; it is not the stdio
 * App Server transport and it is not the MCP server.
 */
export class CodexAppServerClient {
  readonly #options: Required<Omit<CodexAppServerOptions, "clientName" | "clientVersion">> &
    Pick<CodexAppServerOptions, "clientName" | "clientVersion">;
  readonly #listeners = new Set<(event: CodexTurnEvent) => void>();
  readonly #pending = new Map<number, PendingRequest>();
  readonly #activeTurns = new Map<string, string>();
  readonly #loaded = new Set<string>();
  #socket: WebSocket | undefined;
  #connecting: Promise<void> | undefined;
  #nextId = 1;
  #initialized = false;
  #closed = false;

  constructor(options: CodexAppServerOptions) {
    this.#options = {
      socketPath: options.socketPath,
      connectTimeoutMs: options.connectTimeoutMs ?? 5_000,
      requestTimeoutMs: options.requestTimeoutMs ?? 10_000,
      ...(options.clientName ? { clientName: options.clientName } : {}),
      ...(options.clientVersion ? { clientVersion: options.clientVersion } : {}),
    };
  }

  get initialized(): boolean {
    return this.#initialized;
  }

  onEvent(listener: (event: CodexTurnEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  activeTurn(threadId: string): string | undefined {
    return this.#activeTurns.get(threadId);
  }

  async connect(): Promise<void> {
    if (this.#initialized) return;
    if (this.#closed) throw new Error("The Codex App Server client is closed.");
    if (this.#connecting) return this.#connecting;
    const connecting = this.#open().finally(() => {
      this.#connecting = undefined;
    });
    this.#connecting = connecting;
    return connecting;
  }

  async ensureThread(threadId: string): Promise<void> {
    await this.connect();
    if (this.#loaded.has(threadId)) return;
    await this.#request("thread/resume", { threadId, excludeTurns: true });
    this.#loaded.add(threadId);
  }

  /**
   * Adds a compact notice to a thread. It steers the active turn when the
   * App Server reported one and starts a turn when the thread is idle.
   */
  async wake(threadId: string, text: string, cwd?: string): Promise<"turn_started" | "turn_steered"> {
    await this.ensureThread(threadId);
    const input = [{ type: "text", text }];
    const activeTurn = this.activeTurn(threadId);
    if (activeTurn) {
      await this.#request("turn/steer", { threadId, expectedTurnId: activeTurn, input });
      return "turn_steered";
    }
    const response = (await this.#request("turn/start", {
      threadId,
      input,
      approvalPolicy: "never",
      ...(cwd ? { cwd } : {}),
    })) as { turn?: { id?: unknown; status?: unknown } } | undefined;
    const turn = response?.turn;
    if (typeof turn?.id === "string" && turn.status === "inProgress") {
      this.#activeTurns.set(threadId, turn.id);
    }
    return "turn_started";
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const error = new Error("The Codex App Server client closed.");
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.#pending.clear();
    this.#listeners.clear();
    this.#activeTurns.clear();
    this.#loaded.clear();
    await new Promise<void>((resolve) => {
      const socket = this.#socket;
      if (!socket || socket.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      socket.once("close", () => resolve());
      socket.close();
    });
    this.#socket = undefined;
    this.#initialized = false;
  }

  async #open(): Promise<void> {
    const socket = new WebSocket(`ws+unix://${this.#options.socketPath}:/`, {
      handshakeTimeout: this.#options.connectTimeoutMs,
    });
    this.#socket = socket;
    const current = () => this.#socket === socket;
    socket.on("message", (data) => {
      if (current()) this.#receive(data.toString());
    });
    socket.on("close", () => {
      if (current()) this.#disconnect(new Error("The Codex App Server connection closed."));
    });
    socket.on("error", (error) => {
      if (current()) this.#disconnect(error);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("The Codex App Server WebSocket did not open."));
        }, this.#options.connectTimeoutMs);
        socket.once("open", () => {
          clearTimeout(timer);
          resolve();
        });
        socket.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });

      await this.#request("initialize", {
        clientInfo: {
          name: this.#options.clientName ?? clientInfo.name,
          version: this.#options.clientVersion ?? clientInfo.version,
        },
        capabilities: {},
      });
      this.#write({ jsonrpc: "2.0", method: "initialized", params: {} });
      this.#initialized = true;
    } catch (error) {
      if (current()) this.#disconnect(error);
      socket.terminate();
      throw error;
    }
  }

  #receive(raw: string) {
    let message: {
      id?: number;
      method?: string;
      params?: unknown;
      result?: unknown;
      error?: JsonRpcResponse["error"];
    };
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      return;
    }
    if (typeof message.method === "string") {
      if (typeof message.id === "number") {
        // Approvals and other server-initiated requests are declined: a wake
        // notice only needs the Agent Trace MCP tools.
        this.#write({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: "Agent Trace wake client does not handle host requests." },
        });
        return;
      }
      this.#notify(message.method, message.params);
      return;
    }
    if (typeof message.id !== "number") return;
    const pending = this.#pending.get(message.id);
    if (!pending) return;
    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) {
      const error = new Error(message.error.message ?? "Codex App Server request failed.");
      Object.assign(error, { code: message.error.code, data: message.error.data });
      pending.reject(error);
      return;
    }
    pending.resolve(message.result);
  }

  #notify(method: string, params: unknown) {
    const record = typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {};
    const threadId = typeof record.threadId === "string" ? record.threadId : undefined;
    if (!threadId) return;
    if (method === "turn/started") {
      const turn =
        typeof record.turn === "object" && record.turn !== null ? (record.turn as Record<string, unknown>) : {};
      const turnId = typeof turn.id === "string" ? turn.id : undefined;
      if (turnId) this.#activeTurns.set(threadId, turnId);
      this.#emit({ type: "turn_started", threadId, ...(turnId ? { turnId } : {}), active: true });
      return;
    }
    if (method === "turn/completed") {
      this.#activeTurns.delete(threadId);
      this.#emit({ type: "turn_completed", threadId, active: false });
      return;
    }
    if (method === "thread/status/changed") {
      const status =
        typeof record.status === "object" && record.status !== null ? (record.status as Record<string, unknown>) : {};
      const active = status.type === "active";
      if (!active) this.#activeTurns.delete(threadId);
      this.#emit({ type: "status_changed", threadId, active });
      return;
    }
    if (method === "thread/closed" || method === "thread/deleted") {
      this.#activeTurns.delete(threadId);
      this.#loaded.delete(threadId);
      this.#emit({ type: "status_changed", threadId, active: false });
    }
  }

  #emit(event: CodexTurnEvent) {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {
        // A listener must not break the protocol loop.
      }
    }
  }

  #request(method: string, params: unknown): Promise<unknown> {
    if (!this.#socket || this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("The Codex App Server is not connected."));
    }
    return new Promise((resolve, reject) => {
      const id = this.#nextId++;
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Codex App Server request timed out: ${method}`));
      }, this.#options.requestTimeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.#write({ jsonrpc: "2.0", id, method, params });
    });
  }

  #write(message: Record<string, unknown>) {
    this.#socket?.send(JSON.stringify(message));
  }

  #disconnect(error: unknown) {
    const socket = this.#socket;
    this.#socket = undefined;
    this.#initialized = false;
    this.#loaded.clear();
    this.#activeTurns.clear();
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.#pending.clear();
    socket?.terminate();
  }
}

/**
 * Starts the managed Codex App Server daemon when the control socket is absent.
 * Older Codex releases do not implement `app-server daemon`, so a failure only
 * means the caller should use `codex exec resume`.
 */
export async function startCodexAppServerDaemon(
  codexBinary: string,
  options: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<boolean> {
  const { spawn } = await import("node:child_process");
  return new Promise((resolve) => {
    const child = spawn(codexBinary, ["app-server", "daemon", "start"], {
      env: { ...process.env, ...options.env },
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve(false);
    }, options.timeoutMs ?? 10_000);
    child.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}
