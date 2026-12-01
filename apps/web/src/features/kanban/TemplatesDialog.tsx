import type { KanbanBoard, KanbanCard, KanbanItem, KanbanList, Template } from "@agent-trace/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowUpRight, ClipboardList, Columns3, RotateCcw } from "lucide-react";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { DialogPanel, IconButton } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";

type Board = { board: KanbanBoard; lists: KanbanList[] };
export type TemplateMode = "browse" | { source: KanbanCard | KanbanBoard; boardId: string };
const labels = { board: "Quadro", card: "Cartão" };

export function TemplatesDialog({
  workspaceId,
  current,
  mode,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  current?: Board | undefined;
  mode: TemplateMode;
  onClose: () => void;
  onCreated: (item: KanbanItem) => void;
}) {
  return (
    <DialogPanel title={mode === "browse" ? "Templates" : "Salvar como template"} onClose={onClose}>
      {mode === "browse" ? (
        <TemplateLibrary workspaceId={workspaceId} current={current} onCreated={onCreated} />
      ) : (
        <SaveTemplate workspaceId={workspaceId} {...mode} onSaved={onClose} />
      )}
    </DialogPanel>
  );
}

function SaveTemplate({
  workspaceId,
  boardId,
  source,
  onSaved,
}: {
  workspaceId: string;
  boardId: string;
  source: KanbanCard | KanbanBoard;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: ({ title, key }: { title: string; key: string }) => {
      const origin =
        source.kind === "card"
          ? { kind: "card" as const, boardId, cardId: source.id }
          : { kind: "board" as const, boardId: source.id };
      return api.saveTemplate(workspaceId, { source: origin, revision: source.revision, title }, key);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["templates", workspaceId] });
      onSaved();
    },
  });
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ title: String(new FormData(event.currentTarget).get("title")), key: crypto.randomUUID() });
      }}
    >
      <label className="field">
        Nome do template
        <input name="title" maxLength={200} required defaultValue={source.title} />
      </label>
      <button className="action primary" disabled={save.isPending}>
        Salvar template
      </button>
      <RequestError error={save.error} />
    </form>
  );
}

function TemplateLibrary({
  workspaceId,
  current,
  onCreated,
}: {
  workspaceId: string;
  current?: Board | undefined;
  onCreated: (item: KanbanItem) => void;
}) {
  const client = useQueryClient();
  const [status, setStatus] = useState<"active" | "archived">("active");
  const [selected, setSelected] = useState<Template>();
  const library = useCursorPage(["templates", workspaceId, status], (cursor, signal) =>
    api.templates(workspaceId, { status, cursor }, signal),
  );
  const items = library.data?.pages.flatMap((page) => page.items) ?? [];
  const apply = useMutation({
    mutationFn: ({ template, title, listId }: { template: Template; title: string; listId: string }) =>
      api.applyTemplate(
        workspaceId,
        template.id,
        {
          title,
          revision: template.revision,
          ...(template.kind === "card" && current ? { destination: { boardId: current.board.id, listId } } : {}),
        },
        crypto.randomUUID(),
      ),
    onSuccess: onCreated,
  });
  const archive = useMutation({
    mutationFn: (template: Template) =>
      api.archiveTemplate(workspaceId, template.id, template.revision, !template.archivedAt),
    onSuccess: () => {
      setSelected(undefined);
      return client.invalidateQueries({ queryKey: ["templates", workspaceId] });
    },
  });
  return (
    <div className="stack">
      <div className="segmented" aria-label="Estado dos templates" role="group">
        <button type="button" aria-pressed={status === "active"} onClick={() => setStatus("active")}>
          Ativos
        </button>
        <button
          type="button"
          aria-pressed={status === "archived"}
          onClick={() => {
            setStatus("archived");
            setSelected(undefined);
          }}
        >
          Arquivados
        </button>
      </div>
      {library.isPending && <p className="muted">Carregando templates…</p>}
      {library.isSuccess && !items.length && (
        <p className="muted">
          {status === "archived" ? "Nenhum template arquivado." : "Salve um template no menu de um quadro ou cartão."}
        </p>
      )}
      <ul className="record-list">
        {items.map((item) => {
          const Icon = item.kind === "board" ? Columns3 : ClipboardList;
          const applicable = item.kind === "board" || Boolean(current?.lists.length);
          return (
            <li className="template-row" key={item.id}>
              <button
                className="record-row"
                type="button"
                aria-pressed={selected?.id === item.id}
                disabled={!applicable || status === "archived"}
                title={applicable ? undefined : "Abra um quadro com uma lista para usar este template."}
                onClick={() => {
                  apply.reset();
                  setSelected(item);
                }}
              >
                <Icon />
                <span className="record-main">
                  <strong>{item.title}</strong>
                  <span className="muted">{labels[item.kind]}</span>
                </span>
                <ArrowUpRight />
              </button>
              <IconButton
                label={item.archivedAt ? `Restaurar ${item.title}` : `Arquivar ${item.title}`}
                disabled={archive.isPending || apply.isPending}
                onClick={() => archive.mutate(item)}
              >
                {item.archivedAt ? <RotateCcw /> : <Archive />}
              </IconButton>
            </li>
          );
        })}
      </ul>
      <LoadMore available={library.hasNextPage} loading={library.isFetchingNextPage} onClick={library.fetchNextPage} />
      {selected && (
        <form
          className="stack template-form"
          key={selected.id}
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            apply.mutate({
              template: selected,
              title: String(values.get("title")),
              listId: String(values.get("list")),
            });
          }}
        >
          <label className="field">
            {selected.kind === "board" ? "Título do novo quadro" : "Título do novo cartão"}
            <input name="title" required maxLength={200} defaultValue={selected.title} />
          </label>
          {selected.kind === "card" && (
            <label className="field">
              Lista de destino
              <select name="list" required>
                {current?.lists.map(({ id, title }) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="action primary" disabled={apply.isPending}>
            Criar {selected.kind === "board" ? "quadro" : "cartão"}
          </button>
        </form>
      )}
      <RequestError error={apply.error ?? archive.error ?? library.error} />
    </div>
  );
}
