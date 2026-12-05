import type { AgentHistoryItem } from "@agent-trace/contracts";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bot, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { activityVerb } from "../../lib/activity-verbs";
import { api, useCursorPage } from "../../lib/api";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { KnowledgeFrame, knowledgeDate } from "./KnowledgeControls";

export function AgentHistory({ onBack }: { onBack: () => void }) {
  const [workspaceId, setWorkspaceId] = useState<string>();
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  const group = useId();
  const history = useCursorPage(["agent-history", workspaceId], (cursor, signal) =>
    api.agentHistory({ workspaceId, cursor }, signal),
  );
  const workspaces = useCursorPage(["workspaces", "all"], (cursor, signal) =>
    api.workspaces({ status: "all", cursor }, signal),
  );
  const items = history.data?.pages.flatMap((page) => page.items) ?? [];
  const scopeItems = workspaces.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <KnowledgeFrame
      title="Histórico de ações dos agentes"
      description="Atividade registrada no Agent Trace, da mais recente à mais antiga."
      actions={
        <>
          <button ref={back} type="button" className="action quiet" onClick={onBack}>
            <ArrowLeft /> Voltar para agentes
          </button>
          <button
            type="button"
            className="action secondary"
            disabled={history.isFetching}
            onClick={() => void history.refetch()}
          >
            <RefreshCw /> Atualizar
          </button>
        </>
      }
      controls={
        <div className="filter-control">
          <label className="field">
            Workspace
            <select
              value={workspaceId ?? ""}
              onChange={(event) => setWorkspaceId(event.currentTarget.value || undefined)}
            >
              <option value="">Todos os workspaces</option>
              {scopeItems.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                  {workspace.archivedAt ? " (arquivado)" : ""}
                </option>
              ))}
            </select>
          </label>
          <LoadMore
            available={workspaces.hasNextPage}
            loading={workspaces.isFetchingNextPage}
            onClick={workspaces.fetchNextPage}
            label="Carregar mais workspaces"
          />
          <RequestError error={workspaces.error} onRetry={workspaces.refetch} />
        </div>
      }
      list={
        <>
          <RequestError error={history.error} onRetry={history.refetch} />
          {history.isPending && (
            <p className="knowledge-empty muted" role="status">
              Carregando histórico…
            </p>
          )}
          {history.isSuccess && !items.length && (
            <p className="knowledge-empty muted" role="status">
              Nenhuma ação de agente registrada neste escopo.
            </p>
          )}
          <ol className="record-list agent-history-list" aria-label="Ações dos agentes">
            {items.map((entry) => (
              <HistoryRow key={entry.eventId} entry={entry} group={group} />
            ))}
          </ol>
          <LoadMore
            available={history.hasNextPage}
            loading={history.isFetchingNextPage}
            onClick={history.fetchNextPage}
            label="Carregar ações anteriores"
          />
        </>
      }
    />
  );
}

function HistoryRow({ entry, group }: { entry: AgentHistoryItem; group: string }) {
  const [open, setOpen] = useState(false);
  const verb = activityVerb(entry.type);
  return (
    <li>
      <details name={group} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="record-row">
          <span className="agent-avatar">
            {entry.actor.avatar ? (
              <img src={entry.actor.avatar} alt="" referrerPolicy="no-referrer" />
            ) : (
              <Bot aria-hidden="true" />
            )}
          </span>
          <span className="record-main">
            <strong>
              {entry.actor.name} {verb ?? `· ${entry.type}`}
            </strong>
            <span className="muted">
              {entry.entityName && entry.entityName !== entry.workspaceName && `${entry.entityName} · `}
              {entry.workspaceName} ·{" "}
              <time dateTime={entry.occurredAt}>{knowledgeDate.format(new Date(entry.occurredAt))}</time>
            </span>
          </span>
          <ChevronRight aria-hidden="true" />
        </summary>
        {open && <HistoryDetails entry={entry} />}
      </details>
    </li>
  );
}

function HistoryDetails({ entry }: { entry: AgentHistoryItem }) {
  const event = useQuery({
    queryKey: ["agent-history-event", entry.workspaceId, entry.eventId],
    queryFn: ({ signal }) => api.workspaceEvent(entry.workspaceId, entry.eventId, signal),
  });
  const fields = [
    ["Tipo de evento", entry.type],
    ["Data e hora (UTC)", entry.occurredAt],
    ["Evento", entry.eventId],
    ["Recurso", entry.entityId],
    ["Agente", entry.actorId],
    ["Workspace", entry.workspaceId],
    ["Sequência no workspace", entry.sequence],
    ["Sessão", entry.sessionId ?? "Sem sessão"],
    ["Versão do evento", entry.version],
  ];
  return (
    <div className="agent-history-details">
      <dl className="artifact-details">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <code>{value}</code>
            </dd>
          </div>
        ))}
      </dl>
      <RequestError error={event.error} onRetry={event.refetch} />
      {event.isPending && (
        <p className="muted" role="status">
          Carregando dados da ação…
        </p>
      )}
      {event.data && (
        <pre className="artifact-json" aria-label="Dados da ação">
          <code>{JSON.stringify(event.data.payload, null, 2)}</code>
        </pre>
      )}
    </div>
  );
}
