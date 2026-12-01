import type { Automation, KanbanBoard, KanbanList, NewAutomation } from "@agent-trace/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowUpRight, Ellipsis, Pause, Pencil, Play, Plus, RotateCcw, Zap } from "lucide-react";
import { useState } from "react";
import { api, messageForCode, useCursorPage } from "../../lib/api";
import { DialogPanel, IconButton, Menu, MenuItem } from "../../ui/primitives";
import { knowledgeDate, useSequencePage } from "../knowledge/KnowledgeControls";
import { useReferenceNavigation } from "../knowledge/navigation";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { describeTrigger, RuleForm } from "./RuleForm";
import type { Choices } from "./RuleForm";

type View = "active" | "runs" | "archived";
const views: Record<View, string> = { active: "Regras", runs: "Execuções", archived: "Arquivo" };
const statuses = { applied: "Aplicada", skipped: "Ignorada", failed: "Falhou" };

export function AutomationsPanel({
  workspaceId,
  board,
  lists,
  readOnly,
  onClose,
}: {
  workspaceId: string;
  board: KanbanBoard;
  lists: KanbanList[];
  readOnly: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const openReference = useReferenceNavigation();
  const [view, setView] = useState<View>("active");
  const [editing, edit] = useState<Automation | "new">();
  const address = { workspaceId, boardId: board.id };
  const key = ["automations", workspaceId, board.id];
  const status = view === "archived" ? "archived" : "active";
  const rules = useCursorPage(
    [...key, status],
    (cursor, signal) => api.automations(address, { status, cursor }, signal),
    view !== "runs",
  );
  const catalog = useQuery({
    queryKey: ["kanban", workspaceId, "catalog", board.id],
    queryFn: ({ signal }) => api.boardCatalog(address, signal),
  });
  const options: Choices = { lists, labels: [], fields: [] };
  for (const { id, definition, archivedAt } of catalog.data ?? []) {
    if (archivedAt) continue;
    if (definition.kind === "label") options.labels.push({ id, title: definition.title });
    else options.fields.push({ id, ...definition });
  }
  const save = useMutation({
    mutationFn: (input: NewAutomation) =>
      editing && editing !== "new"
        ? api.editAutomation(address, editing.id, { ...input, revision: editing.revision })
        : api.createAutomation(address, input, crypto.randomUUID()),
    onSuccess: () => {
      edit(undefined);
      return client.invalidateQueries({ queryKey: key });
    },
  });
  const update = useMutation({
    mutationFn: ({ item, archive }: { item: Automation; archive?: boolean }) =>
      archive === undefined
        ? api.editAutomation(address, item.id, {
            definition: item.definition,
            title: item.title,
            revision: item.revision,
            enabled: !item.enabled,
          })
        : api.archiveAutomation(address, item.id, item.revision, archive),
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
  const rows = rules.data?.pages.flatMap((page) => page.items) ?? [];
  const firstRule = Boolean(editing && rules.isSuccess && !rows.length);

  return (
    <DialogPanel
      title="Automações do quadro"
      className={`automation-dialog${firstRule ? " automation-dialog-compact" : ""}`}
      onClose={onClose}
    >
      <div className="section-heading automation-toolbar">
        <div className="segmented" role="group" aria-label="Automações">
          {Object.entries(views).map(([id, name]) => (
            <button
              type="button"
              aria-pressed={id === view}
              key={id}
              onClick={() => {
                setView(id as View);
                edit(undefined);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        {view === "active" && !readOnly && !editing && (
          <button
            className="action primary"
            type="button"
            onClick={() => {
              save.reset();
              edit("new");
            }}
          >
            <Plus /> Nova regra
          </button>
        )}
      </div>
      {view === "runs" ? (
        <AutomationHistory
          workspaceId={workspaceId}
          boardId={board.id}
          onCard={(id, title) => {
            onClose();
            openReference({ kind: "card", id, title, boardId: board.id, boardTitle: board.title, archived: false });
          }}
        />
      ) : (
        <div className="automation-grid" data-editing={Boolean(editing && !firstRule)}>
          <div className="automation-list">
            {rules.isPending && (
              <p className="muted" role="status">
                Carregando regras…
              </p>
            )}
            {rules.isSuccess && !rows.length && (
              <p className="muted">
                {status === "archived" ? "Nenhuma regra arquivada." : "Nenhuma regra neste quadro."}
              </p>
            )}
            <ul className="record-list">
              {rows.map((item) => (
                <li className="automation-row" key={item.id}>
                  <button
                    type="button"
                    className="record-row"
                    data-selected={editing !== "new" && editing?.id === item.id}
                    disabled={readOnly || Boolean(item.archivedAt)}
                    onClick={() => {
                      save.reset();
                      edit(item);
                    }}
                  >
                    <Zap />
                    <span className="record-main">
                      <strong>{item.title}</strong>
                      <span className="muted">{describeTrigger(item.definition.trigger, options)}</span>
                    </span>
                    <span className="knowledge-marker" data-enabled={item.enabled}>
                      {item.archivedAt ? "Arquivada" : item.enabled ? "Ativa" : "Pausada"}
                    </span>
                  </button>
                  {!readOnly && (
                    <Menu
                      trigger={
                        <IconButton label={`Ações da regra ${item.title}`}>
                          <Ellipsis />
                        </IconButton>
                      }
                    >
                      {item.archivedAt ? (
                        <MenuItem
                          icon={<RotateCcw />}
                          disabled={update.isPending}
                          onSelect={() => update.mutate({ item, archive: false })}
                        >
                          Restaurar regra
                        </MenuItem>
                      ) : (
                        <>
                          <MenuItem
                            icon={<Pencil />}
                            onSelect={() => {
                              save.reset();
                              edit(item);
                            }}
                          >
                            Editar regra
                          </MenuItem>
                          <MenuItem
                            icon={item.enabled ? <Pause /> : <Play />}
                            disabled={update.isPending}
                            onSelect={() => update.mutate({ item })}
                          >
                            {item.enabled ? "Pausar regra" : "Ativar regra"}
                          </MenuItem>
                          <MenuItem
                            icon={<Archive />}
                            danger
                            disabled={update.isPending}
                            onSelect={() => {
                              edit(undefined);
                              update.mutate({ item, archive: true });
                            }}
                          >
                            Arquivar regra
                          </MenuItem>
                        </>
                      )}
                    </Menu>
                  )}
                </li>
              ))}
            </ul>
            <LoadMore available={rules.hasNextPage} loading={rules.isFetchingNextPage} onClick={rules.fetchNextPage} />
            <RequestError
              error={rules.error ?? catalog.error ?? update.error}
              onRetry={() => Promise.all([rules.refetch(), catalog.refetch()])}
            />
          </div>
          {editing && !readOnly && (
            <RuleForm
              rule={editing === "new" ? undefined : editing}
              key={editing === "new" ? "new" : `${editing.id}:${editing.revision}`}
              options={options}
              onSave={(input) => save.mutate(input)}
              onCancel={() => edit(undefined)}
              busy={save.isPending}
              error={save.error}
            />
          )}
        </div>
      )}
    </DialogPanel>
  );
}

function AutomationHistory({
  workspaceId,
  boardId,
  onCard,
}: {
  workspaceId: string;
  boardId: string;
  onCard: (id: string, title: string) => void;
}) {
  const runs = useSequencePage(["automations", workspaceId, boardId, "runs"], (before, signal) =>
    api.automationRuns({ workspaceId, boardId }, { before }, signal),
  );
  const rows = runs.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div className="automation-history">
      {runs.isPending && (
        <p className="muted" role="status">
          Carregando execuções…
        </p>
      )}
      {runs.isSuccess && !rows.length && <p className="muted">Nenhuma execução registrada.</p>}
      <ul className="record-list">
        {rows.map((run) => (
          <li className="automation-run" key={run.id}>
            <div className="record-main">
              <strong>{run.ruleTitle}</strong>
              <span className="muted">{knowledgeDate.format(new Date(run.createdAt))}</span>
              {run.reason && (
                <span className="muted">
                  {run.reason === "CONDITIONS_UNMET" ? "Condições não atendidas." : messageForCode(run.reason)}
                </span>
              )}
            </div>
            <span className="automation-status" data-status={run.status}>
              {statuses[run.status]}
            </span>
            <button type="button" className="action quiet" onClick={() => onCard(run.cardId, run.cardTitle)}>
              {run.cardTitle} <ArrowUpRight />
            </button>
          </li>
        ))}
      </ul>
      <LoadMore available={runs.hasNextPage} loading={runs.isFetchingNextPage} onClick={runs.fetchNextPage} />
      <RequestError error={runs.error} onRetry={runs.refetch} />
    </div>
  );
}
