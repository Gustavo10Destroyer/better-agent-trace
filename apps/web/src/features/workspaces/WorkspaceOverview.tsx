import { Activity, AudioWaveform, Bookmark, Bot, FolderKanban, Settings2 } from "lucide-react";
import type { DirectoryBinding, EditWorkspace, Session, Workspace } from "@agent-trace/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { KanbanView } from "../kanban/KanbanView";
import { LoadMore, RequestError } from "./Feedback";
import { WorkspaceFeed } from "./WorkspaceFeed";
import { ReferenceNavigation } from "../knowledge/navigation";
import type { WorkspaceView } from "../knowledge/navigation";
import { Timeline } from "../knowledge/Timeline";
import { Checkpoints } from "../knowledge/Checkpoints";
import { Artifacts } from "../knowledge/Artifacts";
import { Agents } from "../knowledge/Agents";

const CoordinationHub = lazy(() =>
  import("../coordination/CoordinationHub").then((module) => ({ default: module.CoordinationHub })),
);

type OverviewProps = {
  workspace: Workspace;
  actorId: string;
  isHost: boolean;
  onArchive: (workspace: Workspace) => void;
  initial?: { request: string; view: WorkspaceView } | undefined;
};
const tabs = [
  { id: "kanban", label: "Quadros", Icon: FolderKanban },
  { id: "coordination", label: "Coordination", Icon: AudioWaveform },
  { id: "timeline", label: "Timeline", Icon: Activity },
  { id: "checkpoints", label: "Checkpoints", Icon: Bookmark },
  { id: "agents", label: "Agentes", Icon: Bot },
  { id: "settings", label: "Configurações do workspace", Icon: Settings2 },
] as const;

export function WorkspaceOverview(props: OverviewProps) {
  return (
    <WorkspaceFeed workspaceId={props.workspace.id}>
      <WorkspaceScreen key={props.initial?.request ?? "workspace"} {...props} />
    </WorkspaceFeed>
  );
}

function WorkspaceScreen({ workspace, actorId, isHost, onArchive, initial }: OverviewProps) {
  const [editing, setEditing] = useState(false);
  const [view, navigate] = useState<WorkspaceView>(initial?.view ?? { panel: "kanban" });
  const { panel } = view;
  const queryClient = useQueryClient();
  function updateCache(next: Workspace) {
    queryClient.setQueryData(["workspace", next.id, "detail"], next);
    void queryClient.invalidateQueries({ queryKey: ["workspaces"] });
  }

  const save = useMutation({
    mutationFn: (input: EditWorkspace) => api.editWorkspace(workspace.id, input),
    onSuccess: (next) => {
      updateCache(next);
      setEditing(false);
    },
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => api.setWorkspaceArchived(workspace.id, workspace.revision, archived),
    onSuccess: (next) => {
      updateCache(next);
      void queryClient.invalidateQueries({ queryKey: ["workspace", next.id, "sessions"] });
      setEditing(false);
      onArchive(next);
    },
  });
  const reload = () => queryClient.invalidateQueries({ queryKey: ["workspace", workspace.id, "detail"] });
  const archived = Boolean(workspace.archivedAt);
  const readOnly = archived || workspace.canWrite === false;

  return (
    <ReferenceNavigation.Provider
      value={(reference) => {
        if (reference.kind === "card") navigate({ panel: "kanban", card: reference });
        else navigate({ panel: reference.kind === "trace" ? "timeline" : "artifacts", item: reference.id });
      }}
    >
      <div className="workspace-stack">
        <header className="workspace-header">
          <div className="workspace-location">
            <span className="workspace-glyph">{Array.from(workspace.name)[0]?.toLocaleUpperCase("pt-BR")}</span>
            <h1 title={workspace.description || undefined}>{workspace.name}</h1>
            {archived && <span className="status-pill">Arquivado</span>}
          </div>
          <nav className="workspace-tabs" aria-label="Seções do workspace">
            {tabs.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className="action quiet"
                aria-label={label}
                aria-current={(panel === "artifacts" ? "checkpoints" : panel) === id ? "page" : undefined}
                onClick={() => navigate({ panel: id })}
              >
                <Icon /> <span>{label}</span>
              </button>
            ))}
          </nav>
        </header>
        {panel === "kanban" && (
          <KanbanView
            key={view.card?.id ?? "board"}
            workspaceId={workspace.id}
            workspaceName={workspace.name}
            actorId={actorId}
            readOnly={readOnly}
            linkedCard={view.card}
            initialBoardId={view.boardId}
            initialListId={view.listId}
            initialArchive={view.archive}
            initialTemplate={view.template}
            onCoordinationConversation={(conversationId) => navigate({ panel: "coordination", conversationId })}
          />
        )}
        {panel === "coordination" && (
          <Suspense
            fallback={
              <p className="muted" role="status">
                Carregando Coordination…
              </p>
            }
          >
            <CoordinationHub
              initialConversationId={view.conversationId}
              isHost={isHost}
              workspace={workspace}
              actorId={actorId}
              readOnly={readOnly}
              onTimeline={(agentId) => navigate({ panel: "timeline", agentId })}
            />
          </Suspense>
        )}
        {panel === "timeline" && (
          <Timeline
            key={view.agentId ?? "all"}
            workspaceId={workspace.id}
            actorId={actorId}
            readOnly={readOnly}
            initialActor={view.agentId}
            selected={view.item}
            onSelect={(item) =>
              navigate({
                panel: "timeline",
                ...(view.agentId ? { agentId: view.agentId } : {}),
                ...(item ? { item } : {}),
              })
            }
          />
        )}
        {panel === "checkpoints" && (
          <Checkpoints
            workspaceId={workspace.id}
            actorId={actorId}
            readOnly={readOnly}
            initialSelection={view.item}
            onArtifacts={() => navigate({ panel: "artifacts" })}
          />
        )}
        {panel === "artifacts" && (
          <Artifacts
            workspaceId={workspace.id}
            readOnly={readOnly}
            selected={view.item}
            onBack={() => navigate({ panel: "checkpoints" })}
            onSelect={(item) => navigate(item ? { panel: "artifacts", item } : { panel: "artifacts" })}
          />
        )}
        {panel === "agents" && (
          <Agents workspaceId={workspace.id} onTimeline={(agentId) => navigate({ panel: "timeline", agentId })} />
        )}
        {panel === "settings" && (
          <div className="section-heading settings-heading">
            <div>
              <h2>Configurações</h2>
              {workspace.description && <p className="muted">{workspace.description}</p>}
            </div>
            <div className="row">
              {!readOnly && (
                <button className="action secondary" onClick={() => setEditing(!editing)}>
                  {editing ? "Fechar edição" : "Editar"}
                </button>
              )}
              {workspace.canWrite !== false && (
                <button
                  className="action secondary"
                  disabled={archive.isPending}
                  onClick={() => archive.mutate(!archived)}
                >
                  {archived ? "Restaurar workspace" : "Arquivar workspace"}
                </button>
              )}
            </div>
          </div>
        )}
        <RequestError error={archive.error} onRetry={reload} />
        {panel === "settings" && editing && !readOnly && (
          <section className="panel panel-section">
            <h2>Editar workspace</h2>
            <form
              className="stack form"
              key={workspace.revision}
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                save.mutate({
                  name: String(data.get("name")),
                  description: String(data.get("description")),
                  revision: workspace.revision,
                });
              }}
            >
              <label className="field">
                Nome do workspace
                <input name="name" defaultValue={workspace.name} required maxLength={120} />
              </label>
              <label className="field">
                Descrição
                <textarea name="description" defaultValue={workspace.description} rows={4} maxLength={32_000} />
              </label>
              <button className="action primary" disabled={save.isPending}>
                Salvar workspace
              </button>
              <RequestError error={save.error} onRetry={reload} />
            </form>
          </section>
        )}
        {panel === "settings" && (
          <>
            <Bindings workspace={workspace} />
            <WorkSessions workspace={workspace} actorId={actorId} />
          </>
        )}
      </div>
    </ReferenceNavigation.Provider>
  );
}

function Bindings({ workspace }: { workspace: Workspace }) {
  const queryClient = useQueryClient();
  const key = ["workspace", workspace.id, "bindings"];
  const bindings = useCursorPage(key, (cursor, signal) => api.bindings(workspace.id, { cursor }, signal));
  const [path, setPath] = useState("");
  const add = useMutation({
    mutationFn: ({ value, idempotencyKey }: { value: string; idempotencyKey: string }) =>
      api.createBinding(workspace.id, value, idempotencyKey),
    onSuccess: () => {
      setPath("");
      void queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const archive = useMutation({
    mutationFn: (binding: DirectoryBinding) =>
      api.setBindingArchived(workspace.id, binding.id, binding.revision, !binding.archivedAt),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const items = bindings.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section className="panel panel-section" aria-labelledby="bindings-title">
      <h2 id="bindings-title">Diretórios vinculados</h2>
      {bindings.isPending && <p className="muted">Carregando diretórios…</p>}
      {bindings.isSuccess && items.length === 0 && <p className="muted">Nenhum diretório vinculado.</p>}
      <ul className="resource-list">
        {items.map((binding) => (
          <li key={binding.id}>
            <div>
              <code>{binding.path}</code>
              {binding.archivedAt && <span className="resource-meta">Arquivado</span>}
            </div>
            {!workspace.archivedAt && workspace.canWrite !== false && (
              <button
                className="action quiet"
                aria-label={`${binding.archivedAt ? "Restaurar vínculo" : "Arquivar vínculo"} ${binding.path}`}
                onClick={() => archive.mutate(binding)}
                disabled={archive.isPending}
              >
                {binding.archivedAt ? "Restaurar" : "Arquivar"}
              </button>
            )}
          </li>
        ))}
      </ul>
      <RequestError error={bindings.error ?? archive.error} onRetry={bindings.refetch} />
      <LoadMore
        available={bindings.hasNextPage}
        loading={bindings.isFetchingNextPage}
        onClick={bindings.fetchNextPage}
      />
      {!workspace.archivedAt && workspace.canWrite !== false && (
        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate({ value: path, idempotencyKey: crypto.randomUUID() });
          }}
        >
          <label className="field">
            Caminho absoluto
            <input
              name="path"
              required
              maxLength={4096}
              spellCheck={false}
              value={path}
              onChange={(event) => setPath(event.currentTarget.value)}
            />
          </label>
          <button className="action secondary" disabled={add.isPending}>
            Vincular diretório
          </button>
        </form>
      )}
      <RequestError error={add.error} />
    </section>
  );
}

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function WorkSessions({ workspace, actorId }: { workspace: Workspace; actorId: string }) {
  const queryClient = useQueryClient();
  const key = ["workspace", workspace.id, "sessions"];
  const sessions = useCursorPage(key, (cursor, signal) => api.sessions(workspace.id, { cursor }, signal));
  const start = useMutation({
    mutationFn: (idempotencyKey: string) => api.startSession(workspace.id, idempotencyKey),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const end = useMutation({
    mutationFn: (session: Session) => api.endSession(workspace.id, session.id, session.revision),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const items = sessions.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section className="panel panel-section" aria-labelledby="sessions-title">
      <div className="section-heading">
        <h2 id="sessions-title">Sessões de trabalho</h2>
        {!workspace.archivedAt && workspace.canWrite !== false && (
          <button
            className="action secondary"
            onClick={() => start.mutate(crypto.randomUUID())}
            disabled={start.isPending}
          >
            Iniciar sessão
          </button>
        )}
      </div>
      {sessions.isPending && <p className="muted">Carregando sessões…</p>}
      {sessions.isSuccess && items.length === 0 && <p className="muted">Nenhuma sessão registrada.</p>}
      <ul className="resource-list">
        {items.map((session) => (
          <li key={session.id}>
            <div>
              <strong>{session.actorName}</strong>
              <span className="resource-meta">
                {session.state === "active" ? "Em andamento" : "Encerrada"} ·{" "}
                <time dateTime={session.startedAt}>{dateTime.format(new Date(session.startedAt))}</time>
              </span>
            </div>
            {session.state === "active" && session.actorId === actorId && (
              <button className="action quiet" onClick={() => end.mutate(session)} disabled={end.isPending}>
                Encerrar sessão
              </button>
            )}
          </li>
        ))}
      </ul>
      <RequestError error={sessions.error ?? end.error} onRetry={sessions.refetch} />
      <RequestError error={start.error} />
      <LoadMore
        available={sessions.hasNextPage}
        loading={sessions.isFetchingNextPage}
        onClick={sessions.fetchNextPage}
      />
    </section>
  );
}
