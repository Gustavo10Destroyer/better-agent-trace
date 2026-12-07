import { workspaceStreamMessageSchema } from "@agent-trace/contracts";
import type { EventActor, EventEnvelope, WorkspacePresenceSnapshot } from "@agent-trace/contracts";

export type WorkspaceConnection = "connecting" | "live" | "reconnecting" | "resetting" | "unauthorized";

export interface WatchWorkspaceOptions {
  after: number;
  onEvents: (events: EventEnvelope[]) => void;
  onReset: () => Promise<number>;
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

  let sequence = options.after;
  let attempt = 0;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const seen = new Set<string>();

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
    void options
      .onReset()
      .then((freshSequence) => {
        if (stopped) return;
        sequence = freshSequence;
        seen.clear();
        connect();
      })
      .catch(schedule);
  }

  function connect() {
    const connection = new WebSocket(url);
    socket = connection;

    connection.addEventListener("open", () => {
      if (stopped || socket !== connection) return;
      connection.send(
        JSON.stringify({
          type: "subscribe",
          after: sequence,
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
      if (frame.type === "reset" || (frame.type === "ready" && frame.sequence !== sequence)) {
        reset(connection);
        return;
      }
      if (frame.type === "ready") {
        attempt = 0;
        options.onState?.("live");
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
          options.onEvents(next);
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
        sequence = last.sequence;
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
