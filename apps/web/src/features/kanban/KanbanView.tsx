import type { WorkspaceConnection } from "@agent-trace/client";
import type { KanbanItem, KanbanScope } from "@agent-trace/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../lib/api";
import { RequestError } from "../workspaces/Feedback";
import { ArchivePanel } from "./ArchivePanel";
import { CreateItem, ItemEditor } from "./ItemForms";
import type { EditTarget } from "./ItemForms";
import { BoardNavigation, KanbanLanes } from "./KanbanDrag";
import { useKanbanFeed } from "./use-kanban-feed";

const connectionLabels: Record<WorkspaceConnection, string> = {
  connecting: "Conectando…",
  live: "Sincronizado",
  reconnecting: "Reconectando…",
  resetting: "Atualizando quadro…",
  unauthorized: "Assinatura indisponível",
};

export function KanbanView({
  workspaceId,
  actorId,
  readOnly,
}: {
  workspaceId: string;
  actorId: string;
  readOnly: boolean;
}) {
  const [selection, select] = useState<string>();
  const [editing, setEditing] = useState<EditTarget>();
  const [showArchive, setShowArchive] = useState(false);
  const client = useQueryClient();
  const queryKey = ["kanban", workspaceId];
  const snapshot = useQuery({
    queryKey: [...queryKey, "snapshot", selection],
    queryFn: ({ signal }) => api.kanbanSnapshot(workspaceId, selection, signal),
    placeholderData: keepPreviousData,
  });
  const connection = useKanbanFeed(workspaceId, snapshot.data !== undefined);
  const refresh = () => client.invalidateQueries({ queryKey });
  const mutation = useMutation({
    mutationFn: (execute: () => Promise<KanbanItem>) => execute(),
    onSettled: refresh,
  });

  if (!snapshot.data) {
    return snapshot.isError ? (
      <RequestError error={snapshot.error} onRetry={snapshot.refetch} />
    ) : (
      <p className="muted" role="status">
        Carregando quadros…
      </p>
    );
  }

  const { board, boards, lanes } = snapshot.data;
  const lists = lanes.map(({ list }) => list);
  const scope: KanbanScope = { workspaceId, kind: "board" };
  const frozen = readOnly || snapshot.isPlaceholderData;

  function scopeOf(item: KanbanItem): KanbanScope {
    if (item.kind === "board") return scope;
    if (item.kind === "list") return { workspaceId, kind: "list", boardId: item.parentId };
    if (!board) throw new Error("A selected board is required for card changes.");
    return { workspaceId, kind: "card", boardId: board.id, listId: item.parentId };
  }

  function edit(item: KanbanItem) {
    setEditing({ item, scope: scopeOf(item) });
  }

  function move(item: KanbanItem, beforeId: string | null, destinationListId?: string) {
    if (mutation.isPending) return;
    mutation.mutate(() => api.moveKanbanItem(scopeOf(item), item.id, item.revision, beforeId, destinationListId));
  }

  function created(item: KanbanItem) {
    if (item.kind === "board") select(item.id);
    void refresh();
  }

  return (
    <section className="kanban-view" aria-label="Kanban">
      <div className="kanban-toolbar">
        <div className="row">
          {!frozen && <CreateItem scope={scope} onCreated={created} />}
          <button
            type="button"
            className="action quiet"
            aria-pressed={showArchive}
            onClick={() => setShowArchive(!showArchive)}
          >
            Arquivo
          </button>
        </div>
        <span className="service-status" role="status">
          <span className={connection === "live" ? "service-dot online" : "service-dot"} aria-hidden="true" />
          {connectionLabels[connection]}
        </span>
      </div>
      <RequestError error={snapshot.error ?? mutation.error} onRetry={refresh} />
      {boards.length > 0 && (
        <BoardNavigation boards={boards} selected={board?.id} readOnly={frozen} onSelect={select} onMove={move} />
      )}
      {showArchive ? (
        <ArchivePanel
          key={board?.id ?? "workspace"}
          workspaceId={workspaceId}
          board={board}
          lists={lists}
          readOnly={frozen}
          onChanged={refresh}
        />
      ) : board ? (
        <>
          <div className="section-heading kanban-board-heading">
            <h2>{board.title}</h2>
            {!frozen && (
              <button type="button" className="action quiet" onClick={() => edit(board)}>
                Editar quadro
              </button>
            )}
          </div>
          <KanbanLanes
            key={board.id}
            board={board}
            lanes={lanes}
            readOnly={frozen}
            onMove={move}
            onEdit={edit}
            onComplete={(card) => {
              const target = scopeOf(card);
              if (target.kind === "card" && !mutation.isPending)
                mutation.mutate(() => api.completeCard(target, card.id, card.revision, !card.completed));
            }}
            onCreated={created}
          />
        </>
      ) : (
        <div className="panel">
          <h2>Nenhum quadro neste workspace</h2>
        </div>
      )}
      {editing && (
        <ItemEditor
          key={editing.item.id}
          target={editing}
          lists={lists}
          cards={lanes.flatMap((lane) => lane.cards)}
          actorId={actorId}
          onClose={() => setEditing(undefined)}
          onChanged={refresh}
        />
      )}
    </section>
  );
}
