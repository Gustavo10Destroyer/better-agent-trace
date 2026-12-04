import type { WorkspaceConnection } from "@agent-trace/client";
import type { EventActor, EventEnvelope } from "@agent-trace/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../../lib/api";

type EventListener = (events: EventEnvelope[]) => readonly string[] | void;
type Feed = {
  workspaceId: string;
  connection: WorkspaceConnection;
  agents: EventActor[];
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
    const all = [
      kanban,
      knowledge,
      workspace,
      templates,
      automations,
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
        const { sequence } = await api.workspaceCursor(workspaceId, controller.signal);
        if (controller.signal.aborted) return;
        stop = api.watchWorkspace(workspaceId, {
          after: sequence,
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
          onPresence: setAgents,
          onState: (state) => {
            live = state === "live";
            setConnection(state);
            if (live) refresh(all);
            else {
              setAgents([]);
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
      value={{ workspaceId, connection, agents, listeners: listeners.current, refreshKanban }}
    >
      {children}
    </WorkspaceFeedContext.Provider>
  );
}
