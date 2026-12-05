import type { EventActor, Session } from "@agent-trace/contracts";
import { Bot, History, ListFilter } from "lucide-react";
import { useRef, useState } from "react";
import { useCursorPage, api } from "../../lib/api";
import { useWorkspaceFeed } from "../workspaces/WorkspaceFeed";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { KnowledgeFrame, knowledgeDate } from "./KnowledgeControls";
import { AgentHistory } from "./AgentHistory";

export function Agents({ workspaceId, onTimeline }: { workspaceId: string; onTimeline: (actorId: string) => void }) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyButton = useRef<HTMLButtonElement>(null);
  const { agents: connected, connection } = useWorkspaceFeed();
  const sessions = useCursorPage(["workspace", workspaceId, "sessions", "agents"], (cursor, signal) =>
    api.sessions(workspaceId, { actorType: "agent", cursor }, signal),
  );
  if (historyOpen)
    return (
      <AgentHistory
        onBack={() => {
          setHistoryOpen(false);
          requestAnimationFrame(() => historyButton.current?.focus());
        }}
      />
    );
  const latest = new Map<string, Session>();
  const profiles = new Map(connected.map((actor) => [actor.id, actor]));
  for (const session of sessions.data?.pages.flatMap(({ items }) => items) ?? []) {
    const current = latest.get(session.actorId);
    if (!current || session.startedAt > current.startedAt) latest.set(session.actorId, session);
    if (!profiles.has(session.actorId)) {
      const actor: EventActor = {
        id: session.actorId,
        name: session.actorName,
        type: "agent",
        avatar: session.actorAvatar ?? null,
      };
      profiles.set(actor.id, actor);
    }
  }
  return (
    <KnowledgeFrame
      title="Agentes"
      description="Presença e sessões de trabalho neste workspace."
      actions={
        <button ref={historyButton} type="button" className="action secondary" onClick={() => setHistoryOpen(true)}>
          <History /> Histórico de ações
        </button>
      }
      list={
        <>
          <RequestError error={sessions.error} onRetry={sessions.refetch} />
          {sessions.isPending && !profiles.size && (
            <p className="knowledge-empty muted" role="status">
              Carregando agentes…
            </p>
          )}
          {sessions.isSuccess && !profiles.size && (
            <p className="knowledge-empty muted">Nenhum agente neste workspace.</p>
          )}
          <ul className="record-list agent-list">
            {[...profiles.values()].map((actor) => {
              const online = connected.some(({ id }) => id === actor.id) && connection === "live";
              const session = latest.get(actor.id);
              return (
                <li key={actor.id} className="agent-row">
                  <span className="agent-avatar">
                    {actor.avatar ? <img src={actor.avatar} alt="" referrerPolicy="no-referrer" /> : <Bot />}
                  </span>
                  <div className="record-main">
                    <strong>{actor.name}</strong>
                    <span className="muted">{actor.id.slice(0, 8)}</span>
                    {session && (
                      <span className="muted agent-session">
                        Sessão {session.id.slice(0, 8)} · {knowledgeDate.format(new Date(session.startedAt))}
                        {session.state === "ended" && " · Encerrada"}
                      </span>
                    )}
                  </div>
                  <span className="agent-presence" data-online={online}>
                    <i /> {connection !== "live" ? "Presença indisponível" : online ? "Conectado" : "Desconectado"}
                  </span>
                  <button type="button" className="action quiet" onClick={() => onTimeline(actor.id)}>
                    <ListFilter /> Ver registros
                  </button>
                </li>
              );
            })}
          </ul>
          <LoadMore
            available={sessions.hasNextPage}
            loading={sessions.isFetchingNextPage}
            onClick={sessions.fetchNextPage}
          />
        </>
      }
    />
  );
}
