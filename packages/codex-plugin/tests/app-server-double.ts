import { createServer, type Server } from "node:http";
import { unlinkSync } from "node:fs";
import { WebSocketServer, type WebSocket } from "ws";

export interface AppServerCall {
  method: string;
  params: Record<string, unknown>;
}

/**
 * Minimal Codex App Server double: WebSocket over a Unix socket, JSON-RPC
 * requests used by the wake path, and notification emission for turn state.
 */
export class FakeCodexAppServer {
  readonly calls: AppServerCall[] = [];
  readonly #http: Server;
  readonly #wss: WebSocketServer;
  readonly #clients = new Set<WebSocket>();
  readonly #turns = new Map<string, string>();
  #turnCounter = 0;

  private constructor(readonly socketPath: string) {
    this.#http = createServer();
    this.#wss = new WebSocketServer({ server: this.#http });
    this.#wss.on("connection", (socket) => {
      this.#clients.add(socket);
      socket.on("close", () => this.#clients.delete(socket));
      socket.on("message", (raw) => this.#handle(socket, raw.toString()));
    });
  }

  static async start(socketPath: string): Promise<FakeCodexAppServer> {
    const server = new FakeCodexAppServer(socketPath);
    await new Promise<void>((resolve, reject) => {
      server.#http.once("error", reject);
      server.#http.listen(socketPath, () => resolve());
    });
    return server;
  }

  activeTurn(threadId: string): string | undefined {
    return this.#turns.get(threadId);
  }

  turnStartCalls() {
    return this.calls.filter((call) => call.method === "turn/start");
  }

  turnSteerCalls() {
    return this.calls.filter((call) => call.method === "turn/steer");
  }

  complete(threadId: string, turnId = this.#turns.get(threadId)): void {
    if (!turnId) return;
    this.#turns.delete(threadId);
    this.#emit("turn/completed", { threadId, turn: { id: turnId, status: "completed" } });
  }

  async close(): Promise<void> {
    for (const client of this.#clients) client.terminate();
    this.#clients.clear();
    await new Promise<void>((resolve) => this.#wss.close(() => resolve()));
    await new Promise<void>((resolve) => this.#http.close(() => resolve()));
    try {
      unlinkSync(this.socketPath);
    } catch {
      // The socket may already be gone.
    }
  }

  #handle(socket: WebSocket, raw: string) {
    let message: { id?: number; method?: string; params?: Record<string, unknown> };
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      return;
    }
    if (!message.method) return;
    const params = message.params ?? {};
    this.calls.push({ method: message.method, params });
    const id = message.id;
    if (id === undefined) return;

    if (message.method === "initialize") {
      this.#respond(socket, id, { userAgent: "fake-codex/0.0.0" });
      return;
    }
    if (message.method === "thread/resume") {
      const threadId = String(params.threadId);
      this.#respond(socket, id, { thread: { id: threadId, status: { type: "idle" } } });
      return;
    }
    if (message.method === "turn/start") {
      const threadId = String(params.threadId);
      const turnId = `turn-${++this.#turnCounter}`;
      this.#turns.set(threadId, turnId);
      this.#respond(socket, id, { turn: { id: turnId, status: "inProgress" } });
      this.#emit("turn/started", { threadId, turn: { id: turnId, status: "inProgress" } });
      return;
    }
    if (message.method === "turn/steer") {
      const threadId = String(params.threadId);
      const expected = String(params.expectedTurnId);
      const active = this.#turns.get(threadId);
      if (active !== expected) {
        this.#respondError(socket, id, -32600, "expected active turn id mismatch");
        return;
      }
      this.#respond(socket, id, {});
      return;
    }
    this.#respondError(socket, id, -32601, `unsupported method ${message.method}`);
  }

  #respond(socket: WebSocket, id: number, result: unknown) {
    socket.send(JSON.stringify({ jsonrpc: "2.0", id, result }));
  }

  #respondError(socket: WebSocket, id: number, code: number, message: string) {
    socket.send(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }));
  }

  #emit(method: string, params: unknown) {
    const frame = JSON.stringify({ jsonrpc: "2.0", method, params });
    for (const client of this.#clients) client.send(frame);
  }
}

/** Returns the text input of a fake App Server turn or steer call. */
export function turnText(call: AppServerCall): string | undefined {
  const input = call.params.input;
  if (!Array.isArray(input)) return undefined;
  const first = input[0] as { text?: unknown } | undefined;
  return typeof first?.text === "string" ? first.text : undefined;
}
