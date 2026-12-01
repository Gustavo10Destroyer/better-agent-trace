import * as Dialog from "@radix-ui/react-dialog";
import type { KanbanBoard, KanbanItem, KanbanScope } from "@agent-trace/contracts";
import { useMutation } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api";
import { IconButton, Popover } from "../../ui/primitives";
import { RequestError } from "../workspaces/Feedback";

const names = { board: "quadro", list: "lista", card: "cartão" };

export function CreateItem({
  scope,
  onCreated,
  primary = false,
}: {
  scope: KanbanScope;
  onCreated: (item: KanbanItem) => void;
  primary?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const noun = names[scope.kind];
  const create = useMutation({
    mutationFn: (title: string) => api.createKanbanItem(scope, title, crypto.randomUUID()),
    onSuccess: (item) => {
      setOpen(false);
      onCreated(item);
    },
  });
  const trigger = (
    <button
      type="button"
      className={`action ${primary ? "primary" : "quiet create-inline"}`}
      onClick={() => {
        create.reset();
        setOpen(true);
      }}
    >
      <Plus /> {scope.kind === "list" ? "Nova lista" : `Novo ${noun}`}
    </button>
  );
  const form = (
    <form
      className="stack kanban-title-form"
      onSubmit={(event) => {
        event.preventDefault();
        const title = String(new FormData(event.currentTarget).get("title")).trim();
        if (title) create.mutate(title);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !create.isPending) setOpen(false);
      }}
    >
      <input
        name="title"
        required
        maxLength={200}
        autoFocus
        placeholder={`Nome d${scope.kind === "list" ? "a" : "o"} ${noun}`}
        aria-label={`Título d${scope.kind === "list" ? "a" : "o"} ${noun}`}
      />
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
  if (scope.kind === "board")
    return (
      <Popover trigger={trigger} open={open} onOpenChange={setOpen} align="end" label="Novo quadro">
        {form}
      </Popover>
    );
  return open ? form : trigger;
}

export function BoardEditor({
  board,
  error,
  onClose,
  onSave,
}: {
  board: KanbanBoard;
  error?: unknown;
  onClose: () => void;
  onSave: (title: string) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="kanban-overlay" />
        <Dialog.Content className="panel kanban-dialog" aria-describedby={undefined}>
          <div className="section-heading">
            <Dialog.Title>Renomear quadro</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Fechar edição">
                <X />
              </IconButton>
            </Dialog.Close>
          </div>
          <form
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              const title = String(new FormData(event.currentTarget).get("title")).trim();
              if (!title) return;
              setBusy(true);
              try {
                if (await onSave(title)) onClose();
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="field">
              Título do quadro
              <input name="title" autoFocus defaultValue={board.title} maxLength={200} required />
            </label>
            <button className="action primary" disabled={busy}>
              Salvar título
            </button>
            <RequestError error={error} />
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
