import * as Dialog from "@radix-ui/react-dialog";
import type { KanbanCard, KanbanItem, KanbanList, KanbanScope } from "@agent-trace/contracts";
import { useMutation } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { api } from "../../lib/api";
import { RequestError } from "../workspaces/Feedback";

const names = { board: "quadro", list: "lista", card: "cartão" };
const CardDetailsPanel = lazy(async () => {
  const module = await import("../cards/CardDetailsPanel");
  return { default: module.CardDetailsPanel };
});

export function CreateItem({ scope, onCreated }: { scope: KanbanScope; onCreated: (item: KanbanItem) => void }) {
  const [open, setOpen] = useState(false);
  const noun = names[scope.kind];
  const create = useMutation({
    mutationFn: ({ title, key }: { title: string; key: string }) => api.createKanbanItem(scope, title, key),
    onSuccess: (item) => {
      setOpen(false);
      onCreated(item);
    },
  });

  if (!open)
    return (
      <button
        type="button"
        className="action secondary"
        onClick={() => {
          create.reset();
          setOpen(true);
        }}
      >
        {scope.kind === "list" ? "+ Nova lista" : `+ Novo ${noun}`}
      </button>
    );

  return (
    <form
      className="stack kanban-title-form"
      onSubmit={(event) => {
        event.preventDefault();
        const title = String(new FormData(event.currentTarget).get("title")).trim();
        if (title) create.mutate({ title, key: crypto.randomUUID() });
      }}
    >
      <label className="field">
        Título d{scope.kind === "list" ? "a" : "o"} {noun}
        <input name="title" required maxLength={200} autoFocus />
      </label>
      <div className="row">
        <button className="action primary" disabled={create.isPending}>
          Adicionar
        </button>
        <button className="action quiet" type="button" disabled={create.isPending} onClick={() => setOpen(false)}>
          Cancelar
        </button>
      </div>
      <RequestError error={create.error} />
    </form>
  );
}

export type EditTarget = { item: KanbanItem; scope: KanbanScope };

export function ItemEditor({
  target,
  lists,
  cards,
  actorId,
  onClose,
  onChanged,
}: {
  target: EditTarget;
  lists: KanbanList[];
  cards: KanbanCard[];
  actorId: string;
  onClose: () => void;
  onChanged: () => unknown;
}) {
  const { item, scope } = target;
  const [details, setDetails] = useState(false);
  const mutation = useMutation({
    mutationFn: (execute: () => Promise<KanbanItem>) => execute(),
    onSuccess: () => {
      void onChanged();
      onClose();
    },
  });

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="kanban-overlay" />
        <Dialog.Content
          className={details ? "panel kanban-dialog card-detail-dialog" : "panel kanban-dialog"}
          aria-describedby={undefined}
        >
          <div className="section-heading">
            <Dialog.Title asChild>
              <h2>{details ? item.title : `Editar ${names[item.kind]}`}</h2>
            </Dialog.Title>
            <Dialog.Close className="action quiet" aria-label="Fechar edição">
              Fechar
            </Dialog.Close>
          </div>
          {scope.kind === "card" && !details && (
            <button type="button" className="action secondary" onClick={() => setDetails(true)}>
              Abrir detalhes do cartão
            </button>
          )}
          {scope.kind === "card" && details ? (
            <Suspense
              fallback={
                <p className="muted" role="status">
                  Carregando dados do cartão…
                </p>
              }
            >
              <CardDetailsPanel
                address={{ workspaceId: scope.workspaceId, boardId: scope.boardId, cardId: item.id }}
                cards={cards}
                actorId={actorId}
              />
            </Suspense>
          ) : (
            <>
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  const title = String(new FormData(event.currentTarget).get("title")).trim();
                  if (title) mutation.mutate(() => api.editKanbanItem(scope, item.id, item.revision, title));
                }}
              >
                <label className="field">
                  Título
                  <input name="title" defaultValue={item.title} required maxLength={200} />
                </label>
                <button className="action primary" disabled={mutation.isPending}>
                  Salvar título
                </button>
              </form>
              {scope.kind === "card" && lists.length > 1 && (
                <form
                  className="inline-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const listId = String(new FormData(event.currentTarget).get("destination"));
                    mutation.mutate(() => api.moveKanbanItem(scope, item.id, item.revision, null, listId));
                  }}
                >
                  <label className="field">
                    Lista de destino
                    <select name="destination" defaultValue={scope.listId} disabled={mutation.isPending}>
                      {lists.map((list) => (
                        <option key={list.id} value={list.id}>
                          {list.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="action secondary" disabled={mutation.isPending}>
                    Mover cartão
                  </button>
                </form>
              )}
              <button
                className="action quiet"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate(() => api.archiveKanbanItem(scope, item.id, item.revision, true))}
              >
                Arquivar {names[item.kind]}
              </button>
              <RequestError
                error={mutation.error}
                onRetry={async () => {
                  await onChanged();
                  onClose();
                }}
              />
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
