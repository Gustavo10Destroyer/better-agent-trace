import { workspaceStreamMessageSchema } from "@agent-trace/contracts";
import type { EventActor, EventEnvelope, WorkspacePresenceSnapshot } from "@agent-trace/contracts";

export type WorkspaceConnection = "connecting" | "live" | "reconnecting" | "resetting" | "unauthorized";

interface WatchEventFeed {
  after: number;
  onEvents: (events: EventEnvelope[]) => void;
  onReset: () => Promise<number>;
}

export interface WatchWorkspaceOptions extends WatchEventFeed {
  private?: WatchEventFeed;
  onPresence?: (agents: EventActor[]) => void;
  onParticipantPresence?: (snapshot: WorkspacePresenceSnapshot) => void;
  hostId?: string | undefined;
  sessionId?: string | undefined;
  onState?: (status: WorkspaceConnection) => void;
}

export function watchWorkspaceEvents(
  apiRoot: string,
  workspaceId: string,
  options: WatchWorkspaceOptions,
  token?: string,
) {
  const url = new URL(`${apiRoot}/workspaces/${encodeURIComponent(workspaceId)}/events`, globalThis.location?.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

  const createFeed = (feed: WatchEventFeed) => ({
    options: feed,
    sequence: feed.after,
    seen: new Set<string>(),
    ready: false,
  });
  const shared = createFeed(options);
  const restricted = options.private && createFeed(options.private);
  let attempt = 0;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function schedule() {
    if (stopped || retry !== undefined) return;
    options.onState?.("reconnecting");
    retry = setTimeout(
      () => {
        retry = undefined;
        connect();
      },
      Math.min(250 * 2 ** Math.min(attempt++, 5), 5_000),
    );
  }

  function reset(connection: WebSocket) {
    socket = undefined;
    connection.close();
    options.onState?.("resetting");
    void Promise.all([shared.options.onReset(), restricted?.options.onReset()])
      .then(([freshSequence, privateSequence]) => {
        if (stopped) return;
        shared.sequence = freshSequence;
        shared.seen.clear();
        if (restricted && privateSequence !== undefined) {
          restricted.sequence = privateSequence;
          restricted.seen.clear();
        }
        connect();
      })
      .catch(schedule);
  }

  function connect() {
    const connection = new WebSocket(url);
    socket = connection;
    shared.ready = false;
    if (restricted) restricted.ready = false;

    connection.addEventListener("open", () => {
      if (stopped || socket !== connection) return;
      connection.send(
        JSON.stringify({
          type: "subscribe",
          after: shared.sequence,
          privateAfter: restricted?.sequence,
          ...(token ? { token } : {}),
          ...(options.onPresence ? { presence: true } : {}),
          ...(options.onParticipantPresence ? { presenceVersion: 2 } : {}),
          hostId: options.hostId,
          sessionId: options.sessionId,
        }),
      );
    });

    connection.addEventListener("message", (message) => {
      if (stopped || socket !== connection) return;
      let frame;
      try {
        frame = workspaceStreamMessageSchema.parse(JSON.parse(String(message.data)));
      } catch {
        reset(connection);
        return;
      }
      if (frame.type === "reset" || frame.type === "private.reset") {
        reset(connection);
        return;
      }
      if (frame.type === "ready" || frame.type === "private.ready") {
        const feed = frame.type === "ready" ? shared : restricted;
        if (!feed || frame.sequence !== feed.sequence) {
          reset(connection);
          return;
        }
        feed.ready = true;
        if (shared.ready && (!restricted || restricted.ready)) {
          attempt = 0;
          options.onState?.("live");
        }
        return;
      }

      if (frame.type === "presence") {
        options.onPresence?.(frame.agents);
        return;
      }
      if (frame.type === "participants.presence") {
        options.onParticipantPresence?.({ version: frame.version, participants: frame.participants });
        return;
      }
      const feed = frame.type === "events" ? shared : restricted;
      if (!feed) {
        reset(connection);
        return;
      }
      const { sequence, seen } = feed;
      const next = frame.events.filter((event) => event.sequence > sequence);
      const batchIds = new Set<string>();
      for (const [index, event] of next.entries()) {
        if (
          event.workspaceId !== workspaceId ||
          event.sequence !== sequence + index + 1 ||
          seen.has(event.eventId) ||
          batchIds.has(event.eventId)
        ) {
          reset(connection);
          return;
        }
        batchIds.add(event.eventId);
      }
      const last = next.at(-1);
      if (last) {
        try {
          feed.options.onEvents(next);
        } catch {
          reset(connection);
          return;
        }
        for (const id of batchIds) seen.add(id);
        while (seen.size > 512) {
          const first = seen.values().next().value;
          if (first === undefined) break;
          seen.delete(first);
        }
        feed.sequence = last.sequence;
      }
    });

    connection.addEventListener("close", ({ code }) => {
      if (stopped || socket !== connection) return;
      socket = undefined;
      if (code === 4401 || code === 4403 || code === 4404) {
        options.onState?.("unauthorized");
        return;
      }
      schedule();
    });
  }

  options.onState?.("connecting");
  connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    const connection = socket;
    socket = undefined;
    if (connection?.readyState === WebSocket.CONNECTING) {
      connection.addEventListener("open", () => connection.close(), { once: true });
    } else {
      connection?.close();
    }
  };
}
