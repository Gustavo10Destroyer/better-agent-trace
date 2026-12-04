import type { Checkpoint, CreateCheckpoint, ReferenceView } from "@agent-trace/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bookmark, Boxes, Plus, X } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api";
import { IconButton } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import {
  IdentityFilters,
  KnowledgeFrame,
  RecordRow,
  ReferencePicker,
  References,
  knowledgeDate,
  useSequencePage,
} from "./KnowledgeControls";

export function Checkpoints({
  workspaceId,
  actorId,
  readOnly,
  onArtifacts,
  initialSelection,
}: {
  workspaceId: string;
  actorId: string;
  readOnly: boolean;
  onArtifacts: () => void;
  initialSelection?: string | undefined;
}) {
  const client = useQueryClient();
  const key = ["knowledge", workspaceId, "checkpoints"];
  const [author, setAuthor] = useState<string>();
  const [sessionId, setSession] = useState<string>();
  const [selected, setSelected] = useState(initialSelection);
  const [creating, setCreating] = useState(false);
  const filters = { actorId: author, ...(sessionId ? { sessionId } : {}) };
  const list = useSequencePage([...key, "list", filters], (before, signal) =>
    api.checkpoints(workspaceId, { ...filters, before }, signal),
  );
  const latest = useQuery({
    queryKey: [...key, "latest", filters],
    queryFn: ({ signal }) => api.latestCheckpoint(workspaceId, filters, signal),
    enabled: !selected && !creating,
  });
  const create = useMutation({
    mutationFn: (input: CreateCheckpoint) => api.createCheckpoint(workspaceId, input, crypto.randomUUID()),
    onSuccess: (checkpoint) => {
      client.setQueryData([...key, checkpoint.id], checkpoint);
      setAuthor(undefined);
      setSession(undefined);
      setCreating(false);
      setSelected(checkpoint.id);
      void client.invalidateQueries({ queryKey: key });
    },
  });
  const rows = list.data?.pages.flatMap(({ items }) => items) ?? [];
  const shownId = selected ?? latest.data?.id;
  return (
    <KnowledgeFrame
      title="Checkpoints"
      description="Retome o trabalho a partir de um contexto salvo."
      actions={
        <>
          <button type="button" className="action secondary" onClick={onArtifacts}>
            <Boxes /> Artefatos
          </button>
          {!readOnly && (
            <button
              type="button"
              className="action primary"
              onClick={() => {
                create.reset();
                setCreating(true);
              }}
            >
              <Plus /> Novo checkpoint
            </button>
          )}
        </>
      }
      controls={
        <IdentityFilters
          workspaceId={workspaceId}
          actorId={author}
          sessionId={sessionId}
          onActor={(value) => {
            setAuthor(value);
            setSelected(undefined);
          }}
          onSession={(value) => {
            setSession(value);
            setSelected(undefined);
          }}
        />
      }
      list={
        <>
          <RequestError
            error={list.error ?? latest.error}
            onRetry={() => Promise.all([list.refetch(), latest.refetch()])}
          />
          {list.isPending && (
            <p className="knowledge-empty muted" role="status">
              Carregando checkpoints…
            </p>
          )}
          {list.isSuccess && !rows.length && <p className="knowledge-empty muted">Nenhum checkpoint encontrado.</p>}
          <ul className="record-list">
            {rows.map((row) => (
              <RecordRow
                key={row.id}
                title={row.objective}
                selected={row.id === shownId && !creating}
                meta={`${row.actorName} · ${knowledgeDate.format(new Date(row.createdAt))}`}
                badge={row.id === rows[0]?.id && <span className="status-pill">Mais recente</span>}
                onClick={() => {
                  setCreating(false);
                  setSelected(row.id);
                }}
              />
            ))}
          </ul>
          <LoadMore
            available={list.hasNextPage}
            loading={list.isFetchingNextPage}
            onClick={list.fetchNextPage}
            automatic={!list.isFetching && !list.isFetchNextPageError}
            label="Carregar mais checkpoints"
          />
        </>
      }
      detail={
        creating ? (
          <CheckpointForm
            workspaceId={workspaceId}
            actorId={actorId}
            pending={create.isPending}
            error={create.error}
            onSave={(input) => create.mutate(input)}
            onCancel={() => setCreating(false)}
          />
        ) : selected ? (
          <CheckpointDetail workspaceId={workspaceId} id={selected} />
        ) : latest.data ? (
          <CheckpointContent entry={latest.data} />
        ) : undefined
      }
    />
  );
}

function CheckpointDetail({ workspaceId, id }: { workspaceId: string; id: string }) {
  const entry = useQuery({
    queryKey: ["knowledge", workspaceId, "checkpoints", id],
    queryFn: ({ signal }) => api.checkpoint(workspaceId, id, signal),
  });
  return entry.data ? (
    <CheckpointContent entry={entry.data} />
  ) : entry.isError ? (
    <RequestError error={entry.error} onRetry={entry.refetch} />
  ) : (
    <p className="knowledge-empty muted" role="status">
      Carregando checkpoint…
    </p>
  );
}
function CheckpointContent({ entry }: { entry: Checkpoint }) {
  return (
    <article className="stack knowledge-entry">
      <span className="row knowledge-marker">
        <Bookmark /> Checkpoint
      </span>
      <h3>{entry.objective}</h3>
      <p className="muted">
        {entry.actorName} · {knowledgeDate.format(new Date(entry.createdAt))}
        {entry.sessionId && <span title={entry.sessionId}> · Sessão {entry.sessionId.slice(0, 8)}</span>}
      </p>
      <div className="checkpoint-content">
        <section>
          <h4>Estado atual</h4>
          <p className="knowledge-text">{entry.currentStatus}</p>
        </section>
        {entry.nextSteps && (
          <section>
            <h4>Próximos passos</h4>
            <p className="knowledge-text">{entry.nextSteps}</p>
          </section>
        )}
        {entry.blockers && (
          <section>
            <h4>Bloqueios</h4>
            <p className="knowledge-text">{entry.blockers}</p>
          </section>
        )}
      </div>
      <References items={entry.referenceViews} />
    </article>
  );
}
function CheckpointForm({
  workspaceId,
  actorId,
  pending,
  error,
  onSave,
  onCancel,
}: {
  workspaceId: string;
  actorId: string;
  pending: boolean;
  error: unknown;
  onSave: (input: CreateCheckpoint) => void;
  onCancel: () => void;
}) {
  const [sessionId, setSession] = useState<string>();
  const [references, setReferences] = useState<ReferenceView[]>([]);
  return (
    <form
      className="stack knowledge-entry"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        onSave({
          objective: String(fields.get("objective")),
          currentStatus: String(fields.get("currentStatus")),
          nextSteps: String(fields.get("nextSteps")),
          blockers: String(fields.get("blockers")),
          ...(sessionId ? { sessionId } : {}),
          references: references.map(({ id, kind }) => ({ id, kind })),
        });
      }}
    >
      <div className="section-heading">
        <h3>Novo checkpoint</h3>
        <IconButton label="Cancelar checkpoint" onClick={onCancel}>
          <X />
        </IconButton>
      </div>
      <label className="field">
        Objetivo
        <input name="objective" required autoFocus maxLength={200} />
      </label>
      <label className="field">
        Estado atual
        <textarea name="currentStatus" required rows={4} maxLength={32_000} />
      </label>
      <label className="field">
        Próximos passos
        <textarea name="nextSteps" rows={2} maxLength={32_000} />
      </label>
      <label className="field">
        Bloqueios
        <textarea name="blockers" rows={2} maxLength={32_000} />
      </label>
      <IdentityFilters workspaceId={workspaceId} sessionId={sessionId} onlySessionOf={actorId} onSession={setSession} />
      <References
        items={references}
        navigable={false}
        onRemove={(ref) => setReferences((list) => list.filter((item) => item.id !== ref.id || item.kind !== ref.kind))}
      />
      <div className="row">
        <ReferencePicker
          workspaceId={workspaceId}
          excluded={references}
          onSelect={(ref) => setReferences((list) => [...list, ref])}
        />
        <button type="submit" className="action primary" disabled={pending}>
          Salvar checkpoint
        </button>
      </div>
      <RequestError error={error} />
    </form>
  );
}
