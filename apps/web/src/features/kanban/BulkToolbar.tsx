import type { BulkCardAction, KanbanCard, KanbanList } from "@agent-trace/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCheck, X } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api";
import { IconButton, Popover } from "../../ui/primitives";
import { RequestError } from "../workspaces/Feedback";

const choices = ["move", "complete", "reopen", "label", "unlabel", "archive"] as const;
type Choice = (typeof choices)[number];
const labels: Record<Choice, string> = {
  move: "Mover para uma lista",
  complete: "Concluir",
  reopen: "Reabrir",
  label: "Adicionar etiqueta",
  unlabel: "Remover etiqueta",
  archive: "Arquivar",
};

export function BulkToolbar({
  workspaceId,
  boardId,
  cards,
  lists,
  visibleIds,
  onSelect,
  onExit,
  onRefresh,
}: {
  workspaceId: string;
  boardId: string;
  cards: KanbanCard[];
  lists: KanbanList[];
  visibleIds: string[];
  onSelect: () => void;
  onExit: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice>("move");
  const labelAction = choice === "label" || choice === "unlabel";
  const address = { workspaceId, boardId };
  const catalog = useQuery({
    queryKey: ["kanban", workspaceId, "catalog", boardId],
    queryFn: ({ signal }) => api.boardCatalog(address, signal),
    enabled: open && labelAction,
  });
  const activeLabels = catalog.data?.filter((entry) => !entry.archivedAt && entry.definition.kind === "label") ?? [];
  const mutation = useMutation({
    mutationFn: (action: BulkCardAction) =>
      api.bulkCards(
        address,
        { action, cards: cards.map(({ id, revision }) => ({ id, revision })) },
        crypto.randomUUID(),
      ),
    onSuccess: onExit,
    onSettled: onRefresh,
  });
  return (
    <div className="bulk-toolbar" role="group" aria-label="Ações em lote">
      <strong role="status">
        {cards.length} {cards.length === 1 ? "selecionado" : "selecionados"}
      </strong>
      <button
        className="action quiet"
        type="button"
        onClick={onSelect}
        disabled={!visibleIds.length || mutation.isPending}
      >
        {visibleIds.length > 100 ? "Selecionar 100 visíveis" : "Selecionar visíveis"}
      </button>
      <Popover
        open={open}
        onOpenChange={setOpen}
        label="Editar seleção"
        trigger={
          <button type="button" className="action secondary" disabled={!cards.length || mutation.isPending}>
            <CheckCheck /> Editar seleção
          </button>
        }
      >
        <form
          className="stack filter-popover"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const action: BulkCardAction =
              choice === "move"
                ? { type: "move", listId: String(fields.get("list")) }
                : labelAction
                  ? { type: "label", labelId: String(fields.get("label")), selected: choice === "label" }
                  : choice === "archive"
                    ? { type: "archive" }
                    : { type: "complete", completed: choice === "complete" };
            mutation.mutate(action);
          }}
        >
          <label className="field">
            Ação
            <select value={choice} onChange={(event) => setChoice(event.currentTarget.value as Choice)}>
              {choices.map((key) => (
                <option key={key} value={key}>
                  {labels[key]}
                </option>
              ))}
            </select>
          </label>
          {choice === "move" && (
            <label className="field">
              Lista de destino
              <select name="list" required>
                {lists.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {labelAction && (
            <label className="field">
              Etiqueta
              <select name="label" required>
                <option value="">{catalog.isPending ? "Carregando etiquetas…" : "Selecione uma etiqueta"}</option>
                {activeLabels.map(({ id, definition }) => (
                  <option key={id} value={id}>
                    {definition.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            className="action primary"
            disabled={!cards.length || mutation.isPending || (labelAction && !activeLabels.length)}
          >
            Aplicar a {cards.length} {cards.length === 1 ? "cartão" : "cartões"}
          </button>
          <RequestError error={mutation.error ?? (labelAction ? catalog.error : null)} />
        </form>
      </Popover>
      <IconButton label="Sair da seleção" onClick={onExit} disabled={mutation.isPending}>
        <X />
      </IconButton>
    </div>
  );
}
