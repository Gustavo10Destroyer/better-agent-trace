import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CoordinationParticipant, Workspace } from "@agent-trace/contracts";
import {
  Activity,
  ArrowUpRight,
  CircleAlert,
  Clock3,
  Layers3,
  MessageSquare,
  Plus,
  ShieldAlert,
  UsersRound,
} from "lucide-react";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { DialogPanel, IconButton } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { useWorkspaceFeed } from "../workspaces/WorkspaceFeed";
import { Communication } from "./Communication";
import type { ChatSelection } from "./ConversationPicker";
import { PersonAvatar } from "./PersonAvatar";
import { ResourcePanel } from "./ResourcePanel";
import { CoordinationTasks, CreateTaskPanel, TaskCardOverlay } from "./CoordinationTasks";
import type { Task } from "./CoordinationTasks";
import "./coordination.css";

const states = { working: "Trabalhando", idle: "Ocioso", blocked: "Bloqueado", waiting: "Aguardando" };
const activityDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function CoordinationHub({
  workspace,
  actorId,
  isHost,
  readOnly,
  onTimeline,
  initialConversationId,
}: {
  workspace: Workspace;
  actorId: string;
  isHost: boolean;
  readOnly: boolean;
  onTimeline: (actorId: string) => void;
  initialConversationId?: string | undefined;
}) {
  const { participants: presence, connection } = useWorkspaceFeed();
  const client = useQueryClient();
  const workspaceId = workspace.id;
  const tree = ["coordination", workspaceId];
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<ChatSelection | undefined>(
    initialConversationId ? { kind: "conversation", id: initialConversationId } : undefined,
  );
  const [inspector, setInspector] = useState<CoordinationParticipant>();
  const [task, setTask] = useState<Task>();
  const [creating, setCreating] = useState(false);
  const [resourceView, setResourceView] = useState<"active" | "conflicts">();
  const roster = useCursorPage([...tree, "roster"], (cursor, signal) =>
    api.coordinationParticipants(workspaceId, { cursor }, signal),
  );
  const overview = useQuery({
    queryKey: [...tree, "overview"],
    queryFn: ({ signal }) => api.coordinationOverview(workspaceId, signal),
  });
  const metrics = overview.data;
  const connected = new Map(presence.map((item) => [item.actor.id, item]));
  const rosterItems = roster.data?.pages.flatMap(({ items }) => items) ?? [];
  const people = new Map(rosterItems.map((person) => [person.id, person]));
  const participant = inspector ? (people.get(inspector.id) ?? inspector) : undefined;
  const direct = useMutation({
    mutationFn: (person: CoordinationParticipant) =>
      api.createConversation(workspaceId, { kind: "direct", participantId: person.id }),
    onSuccess: (room) => {
      client.setQueryData([...tree, "messages", "channel", room.id], room);
      void client.invalidateQueries({ queryKey: [...tree, "messages", "channels"] });
      setSelected({ kind: "conversation", id: room.id });
      setInspector(undefined);
      if (matchMedia("(max-width: 1120px)").matches)
        requestAnimationFrame(() =>
          document.getElementById("coordination-communication")?.scrollIntoView({ block: "start" }),
        );
    },
  });
  const connectedCount =
    connection === "live" ? presence.filter(({ actor }) => actor.type === "agent").length : metrics?.agents.connected;

  return (
    <div className="coordination-workspace" data-expanded={expanded}>
      <header className="coordination-heading">
        <h2>Coordination</h2>
        <div>
          <a className="action quiet coordination-jump" href="#coordination-communication">
            <MessageSquare /> Conversas
          </a>
          {!readOnly && (
            <button className="action primary" type="button" onClick={() => setCreating(true)}>
              <Plus /> Nova tarefa
            </button>
          )}
        </div>
      </header>
      <div className="coordination-layout">
        <div className="coordination-work">
          <div className="panel coordination-metrics" aria-label="Visão geral">
            <div>
              <span>
                <UsersRound /> Agentes conectados
              </span>
              <strong>{connectedCount ?? "—"}</strong>
            </div>
            <div>
              <span>
                <Layers3 /> Disponíveis
              </span>
              <strong>{metrics?.tasks.available ?? "—"}</strong>
            </div>
            <div>
              <span>
                <Activity /> Em andamento
              </span>
              <strong>{metrics?.tasks.running ?? "—"}</strong>
            </div>
            <div>
              <span>
                <CircleAlert /> Bloqueadas
              </span>
              <strong>{metrics?.tasks.blocked ?? "—"}</strong>
            </div>
          </div>
          {metrics && (
            <div className="coordination-agent-summary" aria-label="Estado operacional dos agentes">
              {Object.entries(states).map(([state, label]) => (
                <span key={state}>
                  <i data-state={state} />
                  {label} <strong>{metrics.agents[state as keyof typeof states]}</strong>
                </span>
              ))}
            </div>
          )}
          <RequestError error={overview.error} onRetry={overview.refetch} />
          {Boolean(metrics?.conflicts) && (
            <button className="coordination-conflict" type="button" onClick={() => setResourceView("conflicts")}>
              <ShieldAlert />
              <span>
                {metrics!.conflicts} {metrics!.conflicts === 1 ? "reserva em conflito" : "reservas em conflito"}
              </span>
              <ArrowUpRight />
            </button>
          )}
          <CoordinationTasks workspaceId={workspaceId} people={people} metrics={metrics?.tasks} onOpen={setTask} />
          <section className="panel coordination-section" aria-labelledby="coordination-people-title">
            <header className="coordination-section-heading">
              <h3 id="coordination-people-title">Participantes</h3>
              <button type="button" className="action quiet" onClick={() => setResourceView("active")}>
                Reservas
              </button>
            </header>
            <div className="coordination-people">
              {rosterItems.map((person) => {
                const live = connected.get(person.id);
                const host = live?.connections.find(({ hostName }) => hostName)?.hostName;
                return (
                  <div className="coordination-person" key={person.id}>
                    <button className="coordination-person-main" type="button" onClick={() => setInspector(person)}>
                      <PersonAvatar person={person} connected={Boolean(live)} />
                      <span>
                        <strong>{person.name}</strong>
                        <small>
                          {[person.integration || (person.type === "agent" ? "Agente" : "Humano"), host]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                      <span className="coordination-person-state">
                        {person.state ? states[person.state] : live ? "Conectado" : "Offline"}
                      </span>
                    </button>
                    {!readOnly && person.id !== actorId && (
                      <IconButton
                        label={`Mensagem para ${person.name}`}
                        disabled={direct.isPending}
                        onClick={() => direct.mutate(person)}
                      >
                        <MessageSquare />
                      </IconButton>
                    )}
                  </div>
                );
              })}
              {roster.isSuccess && !rosterItems.length && (
                <p className="coordination-empty">Nenhum participante neste workspace.</p>
              )}
              <LoadMore
                available={roster.hasNextPage}
                loading={roster.isFetchingNextPage}
                onClick={roster.fetchNextPage}
              />
              <RequestError
                error={roster.error ?? direct.error}
                {...(roster.error ? { onRetry: roster.refetch } : {})}
              />
            </div>
          </section>
        </div>
        <Communication
          workspaceId={workspaceId}
          actorId={actorId}
          readOnly={readOnly}
          selected={selected}
          onSelect={setSelected}
          connected={connected}
          people={people}
          expanded={expanded}
          onExpand={() => setExpanded(!expanded)}
          unread={metrics?.inbox}
        />
      </div>
      {participant && (
        <ParticipantDetails
          participant={participant}
          workspaceId={workspaceId}
          connection={connected.get(participant.id)}
          readOnly={readOnly || participant.id === actorId}
          onClose={() => setInspector(undefined)}
          onMessage={() => direct.mutate(participant)}
          onTimeline={() => onTimeline(participant.id)}
          onOpenTask={(task) => {
            setInspector(undefined);
            setTask(task);
          }}
        />
      )}
      {resourceView && (
        <ResourcePanel
          workspaceId={workspaceId}
          actorId={actorId}
          isHost={isHost}
          people={people}
          initial={resourceView}
          readOnly={readOnly}
          onClose={() => setResourceView(undefined)}
        />
      )}
      {creating && (
        <CreateTaskPanel
          workspaceId={workspaceId}
          onClose={() => setCreating(false)}
          onCreate={(created) => {
            setCreating(false);
            setTask(created);
          }}
        />
      )}
      {task && (
        <TaskCardOverlay
          task={task}
          workspace={workspace}
          actorId={actorId}
          onOpen={setTask}
          onClose={() => setTask(undefined)}
          onConversation={(id) => {
            setTask(undefined);
            setSelected({ kind: "conversation", id });
          }}
        />
      )}
    </div>
  );
}

function ParticipantDetails({
  participant,
  workspaceId,
  connection,
  readOnly,
  onClose,
  onMessage,
  onTimeline,
  onOpenTask,
}: {
  participant: CoordinationParticipant;
  workspaceId: string;
  connection?: ReturnType<typeof useWorkspaceFeed>["participants"][number] | undefined;
  readOnly: boolean;
  onClose: () => void;
  onMessage: () => void;
  onTimeline: () => void;
  onOpenTask: (task: Task) => void;
}) {
  const client = useQueryClient();
  const [assignOpen, setAssignOpen] = useState(false);
  const [taskSearch, setTaskSearch] = useState("");
  const work = useQuery({
    queryKey: ["coordination", workspaceId, "tasks", "participant", participant.id],
    queryFn: ({ signal }) => api.tasks(workspaceId, { actorId: participant.id, group: "running", limit: 15 }, signal),
  });
  const q = taskSearch.trim() || undefined;
  const candidates = useCursorPage(
    ["coordination", workspaceId, "tasks", "assign", q],
    (cursor, signal) => api.tasks(workspaceId, { group: "available", cursor, q }, signal),
    assignOpen,
  );
  const assign = useMutation({
    mutationFn: (task: Task) =>
      api.taskCommand(workspaceId, task.cardId, {
        action: "assign",
        actorId: participant.id,
        revision: task.revision,
      }),
    onSuccess: () => {
      setAssignOpen(false);
      void client.invalidateQueries({ queryKey: ["coordination", workspaceId, "tasks"] });
    },
  });
  const reservations = useQuery({
    queryKey: ["coordination", workspaceId, "resources", participant.id],
    queryFn: ({ signal }) => api.reservations(workspaceId, { actorId: participant.id, limit: 15 }, signal),
  });
  const current = useQuery({
    queryKey: [
      "coordination",
      workspaceId,
      "participant-session",
      participant.id,
      connection?.connections[0]?.sessionId,
    ],
    queryFn: connection?.connections[0]?.sessionId
      ? ({ signal }) => api.session(workspaceId, connection.connections[0]!.sessionId!, signal)
      : skipToken,
  });
  return (
    <DialogPanel title={participant.name} onClose={onClose} className="coordination-inspector" focusTitle>
      <div className="stack coordination-person-details">
        <div className="row">
          <PersonAvatar person={participant} connected={Boolean(connection)} />
          <span>{participant.integration || (participant.type === "agent" ? "Agente" : "Humano")}</span>
        </div>
        <dl>
          <div>
            <dt>Conexão</dt>
            <dd>{connection ? "Conectado" : "Offline"}</dd>
          </div>
          <div>
            <dt>Estado operacional</dt>
            <dd>{participant.state ? states[participant.state] : "Sem estado informado"}</dd>
          </div>
          {connection && (
            <div>
              <dt>Conectado desde</dt>
              <dd>
                <time dateTime={connection.connectedAt}>{activityDate.format(new Date(connection.connectedAt))}</time>
              </dd>
            </div>
          )}
          {participant.lastActivityAt && (
            <div>
              <dt>Última atividade</dt>
              <dd>
                <time dateTime={participant.lastActivityAt}>
                  {activityDate.format(new Date(participant.lastActivityAt))}
                </time>
              </dd>
            </div>
          )}
          {connection?.connections.some(({ hostName }) => hostName) && (
            <div>
              <dt>Hosts</dt>
              <dd>
                {[...new Set(connection.connections.flatMap(({ hostName }) => (hostName ? [hostName] : [])))].join(
                  ", ",
                )}
              </dd>
            </div>
          )}
          {current.data && (
            <div>
              <dt>Sessão atual</dt>
              <dd>{current.data.id.slice(0, 8).toUpperCase()}</dd>
            </div>
          )}
        </dl>
        <h3>Tarefas em curso</h3>
        {work.isSuccess && !work.data.items.length && <p className="muted">Sem tarefas em andamento.</p>}
        {work.data?.items.map((task) => (
          <button type="button" key={task.cardId} className="action secondary" onClick={() => onOpenTask(task)}>
            {task.title}
          </button>
        ))}
        <RequestError error={work.error} onRetry={work.refetch} />
        <h3>Recursos reservados</h3>
        {reservations.data?.items.length ? (
          <ul>
            {reservations.data.items.flatMap((lease) =>
              lease.resources.map((resource) => (
                <li key={lease.id + JSON.stringify(resource)}>
                  <code>{resource.key}</code>
                </li>
              )),
            )}
          </ul>
        ) : (
          reservations.isSuccess && <p className="muted">Sem reservas ativas.</p>
        )}
        <RequestError error={reservations.error} onRetry={reservations.refetch} />
        <div className="row">
          {!readOnly && (
            <button className="action primary" type="button" onClick={onMessage}>
              <MessageSquare /> Mensagem
            </button>
          )}
          {!readOnly && (
            <button
              className="action secondary"
              type="button"
              aria-expanded={assignOpen}
              onClick={() => setAssignOpen(!assignOpen)}
            >
              Atribuir tarefa
            </button>
          )}
          <button className="action secondary" type="button" onClick={onTimeline}>
            <Clock3 /> Atividade
          </button>
        </div>
        {assignOpen && (
          <div className="stack">
            <label className="field">
              Buscar tarefa disponível
              <input
                type="search"
                value={taskSearch}
                maxLength={256}
                onChange={(event) => setTaskSearch(event.currentTarget.value)}
              />
            </label>
            <div className="coordination-dialog-choices">
              {candidates.data?.pages
                .flatMap(({ items }) => items)
                .map((task) => (
                  <button
                    key={task.cardId}
                    type="button"
                    className="action quiet"
                    disabled={assign.isPending}
                    onClick={() => assign.mutate(task)}
                  >
                    {task.title}
                  </button>
                ))}
            </div>
            <LoadMore
              available={candidates.hasNextPage}
              loading={candidates.isFetchingNextPage}
              onClick={candidates.fetchNextPage}
            />
            <RequestError error={candidates.error ?? assign.error} />
          </div>
        )}
      </div>
    </DialogPanel>
  );
}
