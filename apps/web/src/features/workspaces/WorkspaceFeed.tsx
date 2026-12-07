import type { WorkspaceConnection } from "@agent-trace/client";
import type { EventActor, EventEnvelope, ParticipantPresence } from "@agent-trace/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../../lib/api";

type EventListener = (events: EventEnvelope[]) => readonly string[] | void;
type Feed = {
  workspaceId: string;
  connection: WorkspaceConnection;
  agents: EventActor[];
  participants: ParticipantPresence[];
  listeners: Set<EventListener>;
  refreshKanban: () => Promise<void>;
};
const WorkspaceFeedContext = createContext<Feed | null>(null);

export function useWorkspaceFeed() {
  const feed = useContext(WorkspaceFeedContext);
  if (!feed) throw new Error("A workspace feed is required.");
  return feed;
}

export function useOptionalWorkspaceFeed() {
  return useContext(WorkspaceFeedContext);
}

export function WorkspaceFeed({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const client = useQueryClient();
  const listeners = useRef(new Set<EventListener>());
  const [connection, setConnection] = useState<WorkspaceConnection>("connecting");
  const [agents, setAgents] = useState<EventActor[]>([]);
  const [participants, setParticipants] = useState<ParticipantPresence[]>([]);
  const refreshKanban = useCallback(
    () => client.invalidateQueries({ queryKey: ["kanban", workspaceId], refetchType: "active" }).then(() => undefined),
    [client, workspaceId],
  );

  useEffect(() => {
    const controller = new AbortController();
    let stop: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let live = false;
    let syncing = false;
    const pending = new Map<string, readonly string[]>();
    const kanban = ["kanban", workspaceId];
    const knowledge = ["knowledge", workspaceId];
    const workspace = ["workspace", workspaceId];
    const templates = ["templates", workspaceId];
    const automations = ["automations", workspaceId];
    const coordination = ["coordination", workspaceId];
    const messages = [...coordination, "messages"];
    const all = [
      kanban,
      knowledge,
      workspace,
      templates,
      automations,
      coordination,
      ["coordination-tasks", "global"],
      ["workspaces"],
      ["actors"],
      ["search"],
      ["participants"],
    ];

    function refresh(keys: readonly string[][]) {
      if (controller.signal.aborted) return;
      for (const key of keys) pending.set(key.join("/"), key);
      if (syncing || !pending.size) return;
      syncing = true;
      void (async () => {
        try {
          while (!controller.signal.aborted && pending.size) {
            const batch = [...pending.values()];
            pending.clear();
            await Promise.all(batch.map((queryKey) => client.invalidateQueries({ queryKey })));
          }
        } finally {
          syncing = false;
        }
      })();
    }

    async function start() {
      try {
        const snapshot = await api.coordinationSync(workspaceId, {}, controller.signal);
        if (controller.signal.aborted) return;
        stop = api.watchWorkspace(workspaceId, {
          after: snapshot.public.sequence,
          onEvents: (events) => {
            const claimed = new Set<string>();
            if (live)
              for (const listener of listeners.current) {
                for (const eventId of listener(events) ?? []) claimed.add(eventId);
              }
            const keys: string[][] = [];
            if (
              events.some(({ eventId, type }) => /^(board|list|card|workspace)\./.test(type) && !claimed.has(eventId))
            )
              keys.push(kanban);
            if (
              events.some(({ type }) =>
                /^(trace|checkpoint|artifact)\.|^(board|list|card)\.(updated|archived|restored|created|moved)$/.test(
                  type,
                ),
              )
            )
              keys.push(knowledge);
            if (events.some(({ type }) => type.startsWith("session.")))
              keys.push([...workspace, "sessions"], ["actors"]);
            if (events.some(({ type }) => type.startsWith("participant.")))
              keys.push(["participants"], ["actors"], workspace, ["workspaces"]);
            else if (events.some(({ actor }) => actor?.type === "agent")) keys.push(["participants"]);
            if (events.some(({ type }) => type.startsWith("workspace."))) keys.push(workspace, ["workspaces"]);
            if (events.some(({ type }) => type.startsWith("template."))) keys.push(templates);
            if (events.some(({ type }) => type.startsWith("automation."))) keys.push(automations);
            if (events.some(({ type }) => /^(task|participant|reservation|git|session|coordination)\./.test(type))) {
              keys.push([...coordination, "overview"], [...coordination, "roster"], [...coordination, "resources"]);
            }
            if (events.some(({ type }) => /^(task|card|board|list)\./.test(type))) {
              keys.push([...coordination, "tasks"], ["coordination-tasks", "global"]);
            }
            if (
              events.some(({ type }) => /^(board|list|card|trace|checkpoint|artifact|template|workspace)\./.test(type))
            )
              keys.push(["search"]);
            refresh(keys);
          },
          onReset: async () => {
            const { sequence: current } = await api.workspaceCursor(workspaceId, controller.signal);
            refresh(all);
            return current;
          },
          private: {
            after: snapshot.private.sequence,
            onEvents: (events) => {
              if (events.some(({ type }) => type === "inbox.changed" || type === "conversation.changed")) {
                refresh([messages, [...coordination, "overview"]]);
              }
              if (events.some(({ type }) => type.startsWith("reservation."))) {
                refresh([
                  [...coordination, "resources"],
                  [...coordination, "overview"],
                ]);
              }
            },
            onReset: async () => {
              const { private: cursor } = await api.coordinationSync(workspaceId, {}, controller.signal);
              refresh([coordination]);
              return cursor.sequence;
            },
          },
          onPresence: setAgents,
          onParticipantPresence: ({ participants }) => setParticipants(participants),
          onState: (state) => {
            live = state === "live";
            setConnection(state);
            if (live) refresh(all);
            else {
              setAgents([]);
              setParticipants([]);
              if (state === "unauthorized") refresh([["actor"], workspace, ["workspaces"], ["search"]]);
            }
          },
        });
      } catch {
        if (!controller.signal.aborted) {
          setConnection("reconnecting");
          retry = setTimeout(() => {
            void start();
          }, 1_500);
        }
      }
    }
    void start();
    return () => {
      controller.abort();
      clearTimeout(retry);
      stop?.();
    };
  }, [client, workspaceId]);

  return (
    <WorkspaceFeedContext.Provider
      value={{ workspaceId, connection, agents, participants, listeners: listeners.current, refreshKanban }}
    >
      {children}
    </WorkspaceFeedContext.Provider>
  );
}
