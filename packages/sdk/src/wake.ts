import type { EventEnvelope } from "@agent-trace/contracts";
import { ApiRequestError } from "./errors.js";
import type { AgentTrace } from "./sdk.js";
import { watchWorkspace } from "./watch.js";

export const wakeEventTypes = [
  "inbox.changed",
  "task.delegate",
  "task.request_review",
  "task.accept_delegation",
  "reservation.conflict",
] as const;

export type WakeEventType = (typeof wakeEventTypes)[number];

/**
 * A compact reason for waking an agent. It intentionally contains no message
 * body, conversation id or participant-authored text.
 */
export type WakeReason =
  | "message"
  | "mention"
  | "direct_message"
  | "task_delegated"
  | "task_review_requested"
  | "task_delegation_accepted"
  | "reservation_conflict";

export interface WakeRequest {
  workspaceId: string;
  sessionKey: string;
  reason: WakeReason;
  eventId: string;
  sequence: number;
  type: WakeEventType;
  actorId: string;
  occurredAt: string;
}

export type WakeOutcome = "delivered" | "skipped";
export type WakeHandler = (request: WakeRequest) => WakeOutcome | void | Promise<WakeOutcome | void>;

export interface WakeTarget {
  /** Stable host session key, such as the root OpenCode conversation or Codex thread. */
  sessionKey: string;
  /** Current Agent Trace session bound to the host session, when one exists. */
  sessionId?: string | undefined;
}

export type WakeTargetProvider = (event: EventEnvelope) => WakeTarget | undefined | Promise<WakeTarget | undefined>;

export type WakeAttention = "addressed" | "mentions" | "all";

export type WakeAuditOutcome =
  | "woken"
  | "skipped"
  | "deduplicated"
  | "attention_filtered"
  | "depth_limited"
  | "cooldown"
  | "rate_limited"
  | "no_target"
  | "revalidation_failed"
  | "delivery_failed";

export interface WakeAuditEntry {
  at: string;
  workspaceId: string;
  sessionKey: string | null;
  eventId: string;
  sequence: number;
  type: WakeEventType;
  actorId: string;
  reason: WakeReason;
  outcome: WakeAuditOutcome;
  contextAvailable: number;
  detail?: string;
}

export interface WakeDispatcherOptions {
  sdk: AgentTrace;
  workspaceId: string;
  target: WakeTarget | WakeTargetProvider;
  wake: WakeHandler;
  events?: readonly WakeEventType[];
  /** `addressed` wakes for mentions, direct conversations and high-priority messages. */
  attention?: WakeAttention;
  /** Minimum interval between wakes caused by the same remote actor. */
  cooldownMs?: number;
  /** Maximum delivered wakes in a rolling minute for this dispatcher. */
  maxPerMinute?: number;
  /** Maximum automation depth accepted from the private event payload. */
  maxDepth?: number;
  /** Number of recent event ids retained for duplicate suppression. */
  dedupLimit?: number;
  /** Number of audit entries retained in memory. */
  auditLimit?: number;
  /** Time allowed for the private stream to become live. */
  readyTimeoutMs?: number;
  revalidate?: boolean;
  signal?: AbortSignal;
  now?: () => number;
  onAudit?: (entry: WakeAuditEntry) => void;
  /** Reported when the private subscription fails after startup. */
  onError?: (error: unknown) => void;
}

const defaultEvents: readonly WakeEventType[] = wakeEventTypes;
const minute = 60_000;

/**
 * Subscribes to the private coordination stream and turns attention-worthy
 * events into compact host wake requests. It never forwards message content or
 * conversation identifiers. Adapters decide how to resume their own session.
 */
export class WakeDispatcher {
  readonly #options: WakeDispatcherOptions;
  readonly #events: ReadonlySet<string>;
  readonly #attention: WakeAttention;
  readonly #controller = new AbortController();
  readonly #seen = new Map<string, true>();
  readonly #lastAttemptByActor = new Map<string, number>();
  readonly #wakeTimes: number[] = [];
  readonly #audit: WakeAuditEntry[] = [];
  readonly #dedupLimit: number;
  readonly #auditLimit: number;
  readonly #onExternalAbort: () => void;
  #started = false;
  #stopped = false;
  #run: Promise<void> | undefined;
  #resolveReady: (() => void) | undefined;
  #rejectReady: ((error: unknown) => void) | undefined;

  constructor(options: WakeDispatcherOptions) {
    this.#options = options;
    this.#events = new Set(options.events ?? defaultEvents);
    this.#attention = options.attention ?? "addressed";
    this.#dedupLimit = Math.max(1, options.dedupLimit ?? 1_000);
    this.#auditLimit = Math.max(1, options.auditLimit ?? 200);
    this.#onExternalAbort = () => this.#controller.abort();
    if (options.signal?.aborted) this.#controller.abort();
    else options.signal?.addEventListener("abort", this.#onExternalAbort, { once: true });
  }

  get auditLog(): readonly WakeAuditEntry[] {
    return this.#audit;
  }

  /** Resolves once the private stream is live and ready for new events. */
  async start(): Promise<void> {
    if (this.#started) return;
    if (this.#stopped) throw new Error("The wake dispatcher is stopped.");
    this.#started = true;
    const signal = this.#controller.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await this.#options.sdk.ready();
      const ready = new Promise<void>((resolve, reject) => {
        this.#resolveReady = resolve;
        this.#rejectReady = reject;
      });
      timer = setTimeout(
        () => this.#rejectReady?.(new Error("The private coordination stream did not become ready.")),
        this.#options.readyTimeoutMs ?? 8_000,
      );
      const sync = await this.#options.sdk.coordination.sync(this.#options.workspaceId, {}, { signal });
      this.#run = this.#consume(sync.private.sequence);
      void this.#run.catch((error: unknown) => {
        if (!signal.aborted) this.#options.onError?.(error);
      });
      await ready;
    } catch (error) {
      this.#stopped = true;
      this.#controller.abort();
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      this.#resolveReady = undefined;
      this.#rejectReady = undefined;
    }
  }

  async stop(): Promise<void> {
    if (this.#stopped) {
      await this.#run?.catch(() => {});
      return;
    }
    this.#stopped = true;
    this.#options.signal?.removeEventListener("abort", this.#onExternalAbort);
    this.#controller.abort();
    this.#rejectReady?.(new Error("The wake dispatcher stopped."));
    await this.#run?.catch(() => {});
  }

  /**
   * Processes one private event. Exposed so an adapter can feed events from its
   * own transport or verify the filters without opening another subscription.
   */
  async ingest(event: EventEnvelope): Promise<void> {
    if (this.#stopped || this.#controller.signal.aborted) return;
    if (!this.#events.has(event.type)) return;
    const type = event.type as WakeEventType;
    const reason = wakeReason(type, event);

    if (!this.#remember(event.eventId)) {
      this.#record(event, type, reason, null, "deduplicated", 0);
      return;
    }
    if (event.actorId === this.#options.sdk.actor?.id) {
      this.#record(event, type, reason, null, "skipped", 0, "The event was caused by this agent.");
      return;
    }
    if (type === "inbox.changed" && !this.#addressed(event)) {
      this.#record(event, type, reason, null, "attention_filtered", 0);
      return;
    }
    const depth = typeof event.payload.automationDepth === "number" ? event.payload.automationDepth : 0;
    if (depth > (this.#options.maxDepth ?? 2)) {
      this.#record(event, type, reason, null, "depth_limited", 0, `automation depth ${depth}`);
      return;
    }

    const target = await this.#target(event);
    if (!target) {
      this.#record(event, type, reason, null, "no_target", 0);
      return;
    }
    if (this.#controller.signal.aborted) return;

    const now = this.#now();
    const previous = this.#lastAttemptByActor.get(event.actorId);
    if (previous !== undefined && now - previous < (this.#options.cooldownMs ?? 2_000)) {
      this.#record(event, type, reason, target.sessionKey, "cooldown", 0);
      return;
    }
    this.#pruneRate(now);
    if (this.#wakeTimes.length >= (this.#options.maxPerMinute ?? 12)) {
      this.#record(event, type, reason, target.sessionKey, "rate_limited", 0);
      return;
    }

    if (this.#options.revalidate !== false) {
      try {
        const context = await this.#options.sdk.coordination.getContext(this.#options.workspaceId, {
          ...(target.sessionId ? { sessionId: target.sessionId } : {}),
          signal: this.#controller.signal,
        });
        if (context.workspace.id !== this.#options.workspaceId || context.actor.id !== this.#options.sdk.actor?.id) {
          throw new Error("The workspace or actor changed before the wake was delivered.");
        }
      } catch (error) {
        this.#record(event, type, reason, target.sessionKey, "revalidation_failed", 0, errorMessage(error));
        if (!this.#retryable(error)) throw error;
        return;
      }
    }

    this.#lastAttemptByActor.set(event.actorId, now);
    this.#wakeTimes.push(now);
    const request: WakeRequest = {
      workspaceId: event.workspaceId,
      sessionKey: target.sessionKey,
      reason,
      eventId: event.eventId,
      sequence: event.sequence,
      type,
      actorId: event.actorId,
      occurredAt: event.occurredAt,
    };

    try {
      const outcome = await this.#options.wake(request);
      if (outcome === "skipped") {
        this.#record(event, type, reason, target.sessionKey, "skipped", 0);
        return;
      }
      const contextAvailable = type === "inbox.changed" ? await this.#markContextAvailable() : 0;
      this.#record(event, type, reason, target.sessionKey, "woken", contextAvailable);
    } catch (error) {
      this.#record(event, type, reason, target.sessionKey, "delivery_failed", 0, errorMessage(error));
    }
  }

  async #consume(privateAfter: number) {
    const { signal } = this.#controller;
    const { sdk, workspaceId } = this.#options;
    try {
      for await (const frame of watchWorkspace(sdk.client, workspaceId, {
        privateAfter,
        signal,
        onState: (state) => {
          if (state === "live") this.#resolveReady?.();
          if (state === "unauthorized") this.#rejectReady?.(new Error("The private stream rejected the credential."));
        },
      })) {
        if (frame.type === "private.event") await this.ingest(frame.event);
        if (frame.type === "private.reset") this.#seen.clear();
      }
    } catch (error) {
      this.#rejectReady?.(error);
      if (!signal.aborted && !(error instanceof ApiRequestError && [401, 403, 404].includes(error.status))) {
        throw error;
      }
    }
  }

  async #target(event: EventEnvelope): Promise<WakeTarget | undefined> {
    const target =
      typeof this.#options.target === "function" ? await this.#options.target(event) : this.#options.target;
    if (!target?.sessionKey) return undefined;
    return target;
  }

  #addressed(event: EventEnvelope): boolean {
    if (this.#attention === "all") return true;
    const payload = event.payload;
    const mentioned = payload.mentioned === true;
    if (this.#attention === "mentions") return mentioned;
    if (mentioned || payload.direct === true) return true;
    return payload.priority === "high" || payload.priority === "urgent";
  }

  #remember(eventId: string): boolean {
    if (this.#seen.has(eventId)) return false;
    this.#seen.set(eventId, true);
    if (this.#seen.size > this.#dedupLimit) {
      const oldest = this.#seen.keys().next().value;
      if (oldest !== undefined) this.#seen.delete(oldest);
    }
    return true;
  }

  #pruneRate(now: number) {
    while (this.#wakeTimes.length && now - this.#wakeTimes[0]! >= minute) this.#wakeTimes.shift();
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  #retryable(error: unknown): boolean {
    if (!(error instanceof ApiRequestError)) return true;
    return ![400, 401, 403, 404].includes(error.status);
  }

  async #markContextAvailable(): Promise<number> {
    if (this.#options.sdk.actor?.type !== "agent") return 0;
    try {
      const page = await this.#options.sdk.messages.inbox(
        this.#options.workspaceId,
        { pending: true, limit: 100 },
        { signal: this.#controller.signal },
      );
      let count = 0;
      for (const item of page.items) {
        await this.#options.sdk.messages.acknowledge(this.#options.workspaceId, item.id, {
          stage: "context_available",
        });
        count += 1;
      }
      return count;
    } catch {
      return 0;
    }
  }

  #record(
    event: EventEnvelope,
    type: WakeEventType,
    reason: WakeReason,
    sessionKey: string | null,
    outcome: WakeAuditOutcome,
    contextAvailable: number,
    detail?: string,
  ) {
    const entry: WakeAuditEntry = {
      at: new Date(this.#now()).toISOString(),
      workspaceId: event.workspaceId,
      sessionKey,
      eventId: event.eventId,
      sequence: event.sequence,
      type,
      actorId: event.actorId,
      reason,
      outcome,
      contextAvailable,
      ...(detail ? { detail } : {}),
    };
    this.#audit.push(entry);
    if (this.#audit.length > this.#auditLimit) this.#audit.shift();
    try {
      this.#options.onAudit?.(entry);
    } catch {
      // Auditing must not interrupt wake delivery.
    }
  }
}

function wakeReason(type: WakeEventType, event: EventEnvelope): WakeReason {
  switch (type) {
    case "inbox.changed":
      if (event.payload.mentioned === true) return "mention";
      if (event.payload.direct === true) return "direct_message";
      return "message";
    case "task.delegate":
      return "task_delegated";
    case "task.request_review":
      return "task_review_requested";
    case "task.accept_delegation":
      return "task_delegation_accepted";
    case "reservation.conflict":
      return "reservation_conflict";
  }
}

/** Compact text safe to place in an agent context. It carries no authored content. */
export function wakeNotice(reason: WakeReason): string {
  const activity = {
    message: "new coordination activity",
    mention: "a message mentions you",
    direct_message: "a direct message is waiting",
    task_delegated: "a task was delegated to you",
    task_review_requested: "a task review was requested",
    task_delegation_accepted: "a delegation was accepted",
    reservation_conflict: "a resource conflict needs attention",
  }[reason];
  return [
    `Agent Trace: ${activity}.`,
    "Call the Agent Trace context tool with coordination for the current snapshot, then message.inbox or the relevant coordination tool.",
    "Acknowledge a message only after processing it.",
  ].join(" ");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
