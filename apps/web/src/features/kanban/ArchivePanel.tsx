import type { KanbanBoard, KanbanItem, KanbanList, KanbanScope } from "@agent-trace/contracts";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { LoadMore, RequestError } from "../workspaces/Feedback";

export function ArchivePanel({
  workspaceId,
  board,
  lists,
  readOnly,
  initialTarget,
  onChanged,
}: {
  workspaceId: string;
  board: KanbanBoard | null;
  lists: KanbanList[];
  readOnly: boolean;
  initialTarget?: "boards" | "lists" | undefined;
  onChanged: () => unknown;
}) {
  const [target, setTarget] = useState<string>(initialTarget ?? "boards");
  const selectedList = lists.find((list) => list.id === target);
  const scope: KanbanScope =
    board && target === "lists"
      ? { workspaceId, kind: "list", boardId: board.id }
      : board && selectedList
        ? { workspaceId, kind: "card", boardId: board.id, listId: selectedList.id }
        : { workspaceId, kind: "board" };
  const archived = useCursorPage(["kanban", workspaceId, "archive", scope], (cursor, signal) =>
    api.kanbanItems(scope, { cursor, status: "archived" }, signal),
  );
  const restore = useMutation({
    mutationFn: (item: KanbanItem) => api.archiveKanbanItem(scope, item.id, item.revision, false),
    onSuccess: () => {
      void onChanged();
    },
  });
  const items = archived.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section className="panel panel-section" aria-labelledby="kanban-archive">
      <h2 id="kanban-archive">Arquivo do Kanban</h2>
      <label className="field">
        Itens arquivados
        <select
          value={(target === "lists" && board) || selectedList ? target : "boards"}
          onChange={(event) => {
            restore.reset();
            setTarget(event.currentTarget.value);
          }}
        >
          <option value="boards">Quadros</option>
          {board && <option value="lists">Listas de {board.title}</option>}
          {lists.map((list) => (
            <option key={list.id} value={list.id}>
              Cartões de {list.title}
            </option>
          ))}
        </select>
      </label>
      {archived.isPending && <p className="muted">Carregando arquivo…</p>}
      {archived.isSuccess && !items.length && <p className="muted">Nenhum item arquivado.</p>}
      <ul className="resource-list">
        {items.map((item) => (
          <li key={item.id}>
            <span>{item.title}</span>
            {!readOnly && (
              <button
                className="action secondary"
                type="button"
                disabled={restore.isPending}
                onClick={() => restore.mutate(item)}
              >
                Restaurar
              </button>
            )}
          </li>
        ))}
      </ul>
      <RequestError error={archived.error ?? restore.error} onRetry={archived.refetch} />
      <LoadMore
        available={archived.hasNextPage}
        loading={archived.isFetchingNextPage}
        onClick={archived.fetchNextPage}
      />
    </section>
  );
}
