import type { AgentTraceClient, WatchWorkspaceOptions, WorkspaceConnection } from "@agent-trace/client";
import type { EventActor, EventEnvelope, WorkspacePresenceSnapshot } from "@agent-trace/contracts";

export type WorkspaceWatchEvent =
  | { type: "event"; event: EventEnvelope }
  | { type: "private.event"; event: EventEnvelope }
  | { type: "private.reset"; sequence: number }
  | { type: "presence"; agents: EventActor[] }
  | ({ type: "participants.presence" } & WorkspacePresenceSnapshot);

export interface WatchOptions {
  /** Sequence to resume after. Use the workspace cursor endpoint for a safe start. */
  after?: number;
  privateAfter?: number;
  /** Ask the server for presence updates in addition to durable events. */
  presence?: boolean;
  participantPresence?: boolean;
  hostId?: string;
  sessionId?: string;
  signal?: AbortSignal;
  onState?: (state: WorkspaceConnection) => void;
}

interface Waiter<T> {
  resolve: (result: IteratorResult<T>) => void;
  reject: (error: unknown) => void;
}

class AsyncQueue<T> {
  readonly #values: T[] = [];
  readonly #waiters = new Set<Waiter<T>>();
  #closed = false;
  #error: unknown;

  push(value: T) {
    if (this.#closed) return;
    const waiter = this.#waiters.values().next().value;
    if (waiter) {
      this.#waiters.delete(waiter);
      waiter.resolve({ value, done: false });
    } else {
      this.#values.push(value);
    }
  }

  next(): Promise<IteratorResult<T>> {
    const value = this.#values.shift();
    if (value !== undefined) return Promise.resolve({ value, done: false });
    if (this.#error !== undefined) return Promise.reject(this.#error);
    if (this.#closed) return Promise.resolve({ value: undefined, done: true });
    return new Promise((resolve, reject) => this.#waiters.add({ resolve, reject }));
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const waiter of this.#waiters) waiter.resolve({ value: undefined, done: true });
    this.#waiters.clear();
  }

  fail(error: unknown) {
    if (this.#closed) return;
    this.#error = error;
    for (const waiter of this.#waiters) waiter.reject(error);
    this.#waiters.clear();
  }
}

/**
 * Subscribes to a workspace stream and yields durable events (and optional
 * presence) as an async iterable. Reconnection and reset handling stay in the
 * typed HTTP client; closing the iterator unsubscribes cleanly.
 */
export async function* watchWorkspace(
  client: AgentTraceClient,
  workspaceId: string,
  options: WatchOptions = {},
): AsyncGenerator<WorkspaceWatchEvent, void, void> {
  const queue = new AsyncQueue<WorkspaceWatchEvent>();
  const watcherOptions: WatchWorkspaceOptions = {
    after: options.after ?? 0,
    hostId: options.hostId,
    sessionId: options.sessionId,
    onEvents(events) {
      for (const event of events) queue.push({ type: "event", event });
    },
    onReset: () => client.workspaceCursor(workspaceId).then(({ sequence }) => sequence),
    onState(state) {
      options.onState?.(state);
      if (state === "unauthorized") queue.fail(new Error("The workspace stream rejected the credential."));
    },
  };
  if (options.presence) {
    watcherOptions.onPresence = (agents) => queue.push({ type: "presence", agents });
  }

  if (options.participantPresence) {
    watcherOptions.onParticipantPresence = (snapshot) => queue.push({ type: "participants.presence", ...snapshot });
  }

  if (options.privateAfter !== undefined) {
    watcherOptions.private = {
      after: options.privateAfter,
      onEvents(events) {
        for (const event of events) queue.push({ type: "private.event", event });
      },
      async onReset() {
        const { private: page } = await client.coordinationSync(workspaceId);
        queue.push({ type: "private.reset", sequence: page.sequence });
        return page.sequence;
      },
    };
  }

  const stop = client.watchWorkspace(workspaceId, watcherOptions);
  const abort = () => queue.close();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) queue.close();

  try {
    for (;;) {
      const result = await queue.next();
      if (result.done) return;
      yield result.value;
    }
  } finally {
    options.signal?.removeEventListener("abort", abort);
    stop();
    queue.close();
  }
}
