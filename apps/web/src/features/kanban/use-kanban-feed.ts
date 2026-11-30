import type { WorkspaceConnection } from "@agent-trace/client";
import type { KanbanSnapshot } from "@agent-trace/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";

export function useKanbanFeed(workspaceId: string, enabled: boolean) {
  const client = useQueryClient();
  const [state, setState] = useState<WorkspaceConnection>("connecting");

  useEffect(() => {
    if (!enabled) return;

    const queryKey = ["kanban", workspaceId];
    const snapshots = client.getQueriesData<KanbanSnapshot>({ queryKey: [...queryKey, "snapshot"] });
    const after = snapshots.reduce((latest, [, data]) => Math.max(latest, data?.sequence ?? 0), 0);
    let stopped = false;
    let refreshing = false;
    let pending = false;

    async function refresh() {
      if (refreshing) {
        pending = true;
        return;
      }
      refreshing = true;
      try {
        do {
          pending = false;
          await client.invalidateQueries({ queryKey });
        } while (pending && !stopped);
      } finally {
        refreshing = false;
      }
    }

    const close = api.watchWorkspace(workspaceId, {
      after,
      onEvents: (events) => {
        if (events.some((event) => /^(board|list|card|workspace)\./.test(event.type))) void refresh();
        if (events.some((event) => event.type.startsWith("workspace."))) {
          void client.invalidateQueries({ queryKey: ["workspace", workspaceId, "detail"] });
          void client.invalidateQueries({ queryKey: ["workspaces"] });
        }
      },
      onReset: async () => {
        const latest = await api.kanbanSnapshot(workspaceId);
        if (!stopped) await refresh();
        return latest.sequence;
      },
      onState: setState,
    });

    return () => {
      stopped = true;
      close();
    };
  }, [client, enabled, workspaceId]);

  return state;
}
