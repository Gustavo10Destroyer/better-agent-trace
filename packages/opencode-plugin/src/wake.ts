import {
  WakeDispatcher,
  wakeNotice,
  type AgentWakeCapabilities,
  type WakeAuditEntry,
  type WakeRequest,
} from "@agent-trace/sdk";
import type { AgentTraceHostRuntime } from "@agent-trace/sdk";
import type { PluginOptions } from "./options.js";

export interface PromptWakeInput {
  sessionID: string;
  text: string;
  delivery: "queue" | "steer";
  resume?: boolean;
  metadata?: Record<string, unknown>;
}

export interface OpenCodeWakeOptions {
  appVersion: string | undefined;
  host: AgentTraceHostRuntime;
  options: PluginOptions;
  prompt: (input: PromptWakeInput) => Promise<unknown>;
  now?: () => number;
  auditLimit?: number;
}

interface RootSession {
  sessionKey: string;
  workspaceId: string;
  sessionId?: string | undefined;
  active: boolean;
  lastActivityAt: number;
}

export interface OpenCodeWakeStatus {
  enabled: true;
  transport: AgentWakeCapabilities["transport"];
  workspaces: number;
  sessions: number;
  activeSessions: number;
  audit: readonly WakeAuditEntry[];
}

/**
 * Maps root OpenCode conversations to their Agent Trace sessions and opens one
 * private wake subscription per observed workspace. Only sessions seen through
 * Agent Trace tools are resumed, so the plugin never prompts an unrelated
 * conversation.
 */
export class OpenCodeWakeCoordinator {
  readonly #roots = new Map<string, RootSession>();
  readonly #dispatchers = new Map<string, WakeDispatcher>();
  readonly #starting = new Map<string, Promise<void>>();
  readonly #learning = new Map<string, Promise<void>>();
  readonly #audit: WakeAuditEntry[] = [];
  readonly #auditLimit: number;
  #stopped = false;

  constructor(readonly options: OpenCodeWakeOptions) {
    this.#auditLimit = Math.max(1, options.auditLimit ?? 500);
  }

  /** Capability object reported by `context.status` while the coordinator is live. */
  capabilities(): AgentWakeCapabilities {
    return {
      transport: "opencode_session",
      wakesIdleAgents: true,
      rateLimit: {
        perMinute: this.options.options.wakeRatePerMinute,
        pairCooldownMs: this.options.options.wakeCooldownMs,
      },
      contextAvailableOnDelivery: true,
    };
  }

  status(): OpenCodeWakeStatus {
    return {
      enabled: true,
      transport: "opencode_session",
      workspaces: this.#dispatchers.size,
      sessions: this.#roots.size,
      activeSessions: [...this.#roots.values()].filter((root) => root.active).length,
      audit: this.#audit.slice(-50),
    };
  }

  /** Records a tool call and refreshes the root's workspace and session binding. */
  async learn(sessionKey: string): Promise<void> {
    if (this.#stopped) return;
    this.touch(sessionKey);
    const running = this.#learning.get(sessionKey);
    if (running) return running;
    const learning = this.#learn(sessionKey)
      .catch(() => {})
      .finally(() => this.#learning.delete(sessionKey));
    this.#learning.set(sessionKey, learning);
    return learning;
  }

  touch(sessionKey: string) {
    if (this.#stopped) return;
    const now = this.#now();
    const root = this.#roots.get(sessionKey);
    if (root) {
      root.active = true;
      root.lastActivityAt = now;
      return;
    }
    this.#roots.set(sessionKey, {
      sessionKey,
      workspaceId: "",
      active: true,
      lastActivityAt: now,
    });
  }

  /** Updates activity for a root conversation. Child sessions are resolved by the caller. */
  setActive(sessionKey: string, active: boolean) {
    const root = this.#roots.get(sessionKey);
    if (!root) return;
    root.active = active;
    root.lastActivityAt = this.#now();
  }

  forget(sessionKey: string) {
    this.#roots.delete(sessionKey);
    for (const [workspaceId, dispatcher] of this.#dispatchers) {
      if (this.#targetFor(workspaceId)) continue;
      this.#dispatchers.delete(workspaceId);
      void dispatcher.stop();
    }
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    await Promise.all([...this.#dispatchers.values()].map((dispatcher) => dispatcher.stop()));
    this.#dispatchers.clear();
    this.#roots.clear();
    this.#starting.clear();
    this.#learning.clear();
  }

  async #learn(sessionKey: string) {
    const scope = await this.options.host.read(sessionKey);
    let root = this.#roots.get(sessionKey);
    if (!root) {
      root = { sessionKey, workspaceId: "", active: false, lastActivityAt: this.#now() };
      this.#roots.set(sessionKey, root);
    }
    root.workspaceId = scope.workspaceId;
    root.sessionId = scope.sessionId;
    await this.#ensure(scope.workspaceId);
  }

  async #ensure(workspaceId: string) {
    if (this.#dispatchers.has(workspaceId) || this.#stopped) return;
    const starting = this.#starting.get(workspaceId);
    if (starting) return starting;
    const start = this.#start(workspaceId).finally(() => this.#starting.delete(workspaceId));
    this.#starting.set(workspaceId, start);
    return start;
  }

  async #start(workspaceId: string) {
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
      onError: () => {
        this.#dispatchers.delete(workspaceId);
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
    const candidates = [...this.#roots.values()].filter((root) => root.workspaceId === workspaceId);
    if (!candidates.length) return undefined;
    const active = candidates.filter((root) => root.active);
    const pool = active.length ? active : candidates;
    pool.sort((first, second) => second.lastActivityAt - first.lastActivityAt);
    const target = pool[0]!;
    return { sessionKey: target.sessionKey, sessionId: target.sessionId };
  }

  async #wake(request: WakeRequest) {
    const root = this.#roots.get(request.sessionKey);
    if (!root) return "skipped" as const;
    const delivery = root.active ? "steer" : "queue";
    await this.options.prompt({
      sessionID: request.sessionKey,
      text: wakeNotice(request.reason),
      delivery,
      ...(delivery === "queue" ? { resume: true } : {}),
      metadata: {
        agentTrace: {
          eventId: request.eventId,
          sequence: request.sequence,
          type: request.type,
          reason: request.reason,
        },
      },
    });
    root.active = true;
    root.lastActivityAt = this.#now();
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
