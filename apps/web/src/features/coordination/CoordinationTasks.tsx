import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CoordinationParticipant, TaskPageQuery, TaskState, Workspace } from "@agent-trace/contracts";
import {
  Activity,
  ArrowUp,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  GitPullRequest,
  Globe,
  Search,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { DialogPanel, IconButton } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { PersonAvatar } from "./PersonAvatar";

const CardDetailsPanel = lazy(() =>
  import("../cards/CardDetailsPanel").then((module) => ({ default: module.CardDetailsPanel })),
);
export type Task = Awaited<ReturnType<typeof api.tasks>>["items"][number];
type Group = NonNullable<TaskPageQuery["group"]>;
const views = [
  { id: "running", label: "Em curso" },
  { id: "available", label: "Task Pool" },
  { id: "blocked", label: "Bloqueadas" },
] as const;
const states: Record<TaskState, string> = {
  available: "Disponível",
  claimed: "Assumida",
  in_progress: "Em andamento",
  blocked: "Bloqueada",
  waiting: "Aguardando",
  ready_for_review: "Em revisão",
  completed: "Concluída",
  cancelled: "Cancelada",
};
const priorities = { urgent: "Urgente", high: "Alta", normal: "Normal", low: "Baixa" };
const changedAt = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short" });

export function CoordinationTasks({
  workspaceId,
  people,
  metrics,
  onOpen,
}: {
  workspaceId: string;
  people: Map<string, CoordinationParticipant>;
  metrics?: Awaited<ReturnType<typeof api.coordinationOverview>>["tasks"] | undefined;
  onOpen: (task: Task) => void;
}) {
  const [view, setView] = useState<Group>("running");
  const [global, setGlobal] = useState(false);
  const [search, setSearch] = useState(false);
  const [text, setText] = useState("");
  const q = text.trim() || undefined;
  const scope = global && view === "available" ? undefined : workspaceId;
  const key = scope ? ["coordination", scope, "tasks"] : ["coordination-tasks", "global"];
  const tasks = useCursorPage([...key, view, q], (cursor, signal) =>
    api.tasks(scope, { cursor, group: view, q, limit: 25 }, signal),
  );
  const rows = tasks.data?.pages.flatMap(({ items }) => items) ?? [];
  return (
    <section className="panel coordination-section" aria-labelledby="coordination-task-title">
      <header className="coordination-section-heading">
        <h3 id="coordination-task-title">Tarefas</h3>
        <IconButton
          label="Buscar tarefas"
          aria-expanded={search}
          onClick={() => {
            setSearch(!search);
            setText("");
          }}
        >
          <Search />
        </IconButton>
      </header>
      <div className="coordination-task-tabs" aria-label="Visões de tarefas">
        {views.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>
            {label}
            {metrics && (id !== "available" || scope) && <small>{metrics[id]}</small>}
          </button>
        ))}
        {view === "available" && (
          <button
            type="button"
            className="coordination-scope"
            aria-pressed={global}
            aria-label="Todos os workspaces"
            onClick={() => setGlobal(!global)}
          >
            <Globe /> {global ? "Global" : "Workspace"}
          </button>
        )}
      </div>
      {search && (
        <div className="coordination-task-search">
          <input
            autoFocus
            type="search"
            aria-label="Filtrar tarefas"
            maxLength={256}
            value={text}
            onChange={(event) => setText(event.currentTarget.value)}
          />
        </div>
      )}
      <div className="coordination-task-list">
        {rows.map((task) => (
          <TaskRow
            key={task.cardId}
            task={task}
            global={!scope}
            owner={people.get(task.lease?.actorId ?? task.assignedActorId ?? "")}
            onOpen={() => onOpen(task)}
          />
        ))}
        {tasks.isSuccess && !rows.length && (
          <p className="coordination-empty">
            {q
              ? "Nenhuma tarefa encontrada."
              : view === "blocked"
                ? "Nenhuma tarefa bloqueada."
                : view === "available"
                  ? "Nenhuma tarefa disponível no pool."
                  : "Nenhuma tarefa em andamento."}
          </p>
        )}
        <LoadMore available={tasks.hasNextPage} loading={tasks.isFetchingNextPage} onClick={tasks.fetchNextPage} />
        <RequestError error={tasks.error} onRetry={tasks.refetch} />
      </div>
    </section>
  );
}

function TaskRow({
  task,
  global,
  owner,
  onOpen,
}: {
  task: Task;
  global: boolean;
  owner?: CoordinationParticipant | undefined;
  onOpen: () => void;
}) {
  const blocked = task.state === "blocked" || task.blockedBy > 0;
  const Icon = blocked
    ? CircleAlert
    : task.state === "available"
      ? CircleDashed
      : task.state === "ready_for_review"
        ? GitPullRequest
        : Activity;
  return (
    <button type="button" className="coordination-task" onClick={onOpen}>
      <span className="coordination-task-icon" data-blocked={blocked}>
        <Icon />
      </span>
      <span className="coordination-task-label">
        <strong>{task.title}</strong>
        <small>
          {[
            global ? task.workspaceName : task.boardTitle,
            states[task.state],
            task.blocker || (task.blockedBy ? `${task.blockedBy} dependências` : undefined),
          ]
            .filter(Boolean)
            .join(" · ")}
          {" · "}
          <time dateTime={task.updatedAt}>{changedAt.format(new Date(task.updatedAt))}</time>
        </small>
      </span>
      <span className="coordination-task-priority" data-priority={task.priority}>
        {(task.priority === "high" || task.priority === "urgent") && <ArrowUp />}
        {priorities[task.priority]}
      </span>
      <span className="coordination-task-owner">
        {owner ? (
          <>
            <PersonAvatar person={owner} />
            {owner.name}
          </>
        ) : task.assignedActorId ? (
          "Atribuída"
        ) : (
          "Sem titular"
        )}
      </span>
      <span className="coordination-task-progress" aria-label={`Progresso ${task.progress}%`}>
        <progress value={task.progress} max={100} aria-label="Progresso" />
        {task.progress}%
      </span>
      <ChevronRight className="coordination-task-arrow" />
    </button>
  );
}

export function CreateTaskPanel({
  workspaceId,
  onCreate,
  onClose,
}: {
  workspaceId: string;
  onCreate: (task: Task) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [boardId, setBoardId] = useState("");
  const [listId, setListId] = useState("");
  const [title, setTitle] = useState("");
  const destination = useQuery({
    queryKey: ["kanban", workspaceId, "coordination-create", boardId],
    queryFn: ({ signal }) => api.kanbanSnapshot(workspaceId, boardId || undefined, signal),
  });
  const board = destination.data?.board;
  const lists = destination.data?.lanes.map(({ list }) => list) ?? [];
  const list = lists.find(({ id }) => id === listId) ?? lists[0];
  const create = useMutation({
    mutationFn: ({ boardId, listId, key }: { boardId: string; listId: string; key: string }) =>
      api.createTask(workspaceId, { boardId, listId, title }, key),
    onSuccess: (task) => {
      void client.invalidateQueries({ queryKey: ["coordination", workspaceId] });
      onCreate(task);
    },
  });
  return (
    <DialogPanel title="Nova tarefa" className="coordination-inspector" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (board && list && title.trim())
            create.mutate({ boardId: board.id, listId: list.id, key: crypto.randomUUID() });
        }}
      >
        <label className="field">
          Título do cartão
          <input required maxLength={200} value={title} onChange={(event) => setTitle(event.currentTarget.value)} />
        </label>
        <label className="field">
          Quadro
          <select
            value={boardId || board?.id || ""}
            onChange={(event) => {
              setBoardId(event.currentTarget.value);
              setListId("");
            }}
          >
            {!destination.data?.boards.length && <option value="">Nenhum quadro</option>}
            {destination.data?.boards.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Lista
          <select value={list?.id ?? ""} onChange={(event) => setListId(event.currentTarget.value)}>
            {!lists.length && <option value="">Nenhuma lista</option>}
            {lists.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
        {destination.isSuccess && !lists.length && (
          <p className="muted">Crie um quadro com uma lista na seção Quadros.</p>
        )}
        <RequestError error={destination.error ?? create.error} />
        <button
          type="submit"
          className="action primary"
          disabled={!board || !list || !title.trim() || create.isPending}
        >
          Criar tarefa
        </button>
      </form>
    </DialogPanel>
  );
}

export function TaskCardOverlay({
  task,
  workspace,
  actorId,
  onOpen,
  onClose,
  onConversation,
}: {
  task: Task;
  workspace: Workspace;
  actorId: string;
  onOpen: (task: Task) => void;
  onClose: () => void;
  onConversation: (id: string) => void;
}) {
  const snapshot = useQuery({
    queryKey: ["kanban", task.workspaceId, "coordination-overlay", task.boardId],
    queryFn: ({ signal }) => api.kanbanSnapshot(task.workspaceId, task.boardId, signal),
  });
  const target = useQuery({
    queryKey: ["workspace", task.workspaceId, "detail"],
    queryFn: task.workspaceId === workspace.id ? skipToken : ({ signal }) => api.workspace(task.workspaceId, signal),
  });
  const destination = task.workspaceId === workspace.id ? workspace : target.data;
  const board = snapshot.data?.board;
  if (!destination || !board)
    return (
      <DialogPanel title={task.title} className="coordination-inspector" onClose={onClose}>
        {snapshot.isPending || target.isFetching ? <p role="status">Carregando cartão…</p> : null}
        <RequestError error={snapshot.error ?? target.error} />
      </DialogPanel>
    );
  const cards = snapshot.data?.lanes.flatMap(({ cards }) => cards) ?? [];
  return (
    <Suspense
      fallback={
        <p className="sr-only" role="status">
          Abrindo cartão…
        </p>
      }
    >
      <CardDetailsPanel
        key={task.cardId}
        address={{ workspaceId: task.workspaceId, boardId: task.boardId, cardId: task.cardId }}
        workspaceName={destination.name}
        boardName={board.title}
        actorId={actorId}
        lists={snapshot.data?.lanes.map(({ list }) => list) ?? []}
        cards={cards}
        showCoordination
        onCoordinationConversation={workspace.id === task.workspaceId ? onConversation : undefined}
        readOnly={Boolean(destination.archivedAt || destination.canWrite === false)}
        onClose={onClose}
        onOpen={(card) => onOpen({ ...task, cardId: card.id, title: card.title, listId: card.parentId })}
      />
    </Suspense>
  );
}
