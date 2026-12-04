import type { CreateTrace, ReferenceView, Trace, TraceKind, TracePageQuery } from "@agent-trace/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Ellipsis, GitBranch, Pencil, Plus, RotateCcw, Search, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { api } from "../../lib/api";
import { IconButton, Menu, MenuItem } from "../../ui/primitives";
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

const kinds: Record<TraceKind, string> = {
  hypothesis: "Hipótese",
  discovery: "Descoberta",
  conclusion: "Conclusão",
  decision: "Decisão",
};
function TraceKindBadge({ kind }: { kind: TraceKind }) {
  return (
    <span className="trace-kind" data-kind={kind}>
      {kinds[kind]}
    </span>
  );
}
function KindPicker({
  value,
  onChange,
  all = false,
}: {
  value?: TraceKind | undefined;
  onChange: (value: TraceKind | undefined) => void;
  all?: boolean;
}) {
  return (
    <label className="field">
      Tipo
      <select
        value={value ?? ""}
        onChange={(event) => onChange((event.currentTarget.value || undefined) as TraceKind | undefined)}
      >
        {all && <option value="">Todos os tipos</option>}
        {Object.entries(kinds).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Timeline({
  workspaceId,
  actorId,
  readOnly,
  selected,
  onSelect,
  initialActor,
}: {
  workspaceId: string;
  actorId: string;
  readOnly: boolean;
  selected?: string | undefined;
  initialActor?: string | undefined;
  onSelect: (id: string | undefined) => void;
}) {
  const client = useQueryClient();
  const key = ["knowledge", workspaceId, "timeline"];
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<TraceKind>();
  const [author, setAuthor] = useState(initialActor);
  const [sessionId, setSessionId] = useState<string>();
  const [status, setStatus] = useState<NonNullable<TracePageQuery["status"]>>("active");
  const [form, setForm] = useState<Trace | "new">();
  const query = {
    search: useDeferredValue(search.trim()) || undefined,
    kind,
    actorId: author,
    status,
    ...(sessionId ? { sessionId } : {}),
  };
  const list = useSequencePage([...key, "list", query], (before, signal) =>
    api.traces(workspaceId, { ...query, before }, signal),
  );
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const refresh = () => client.invalidateQueries({ queryKey: ["knowledge", workspaceId] });
  const save = useMutation({
    mutationFn: (input: CreateTrace) =>
      form && form !== "new"
        ? api.editTrace(workspaceId, form.id, {
            kind: input.kind,
            title: input.title,
            body: input.body,
            references: input.references ?? [],
            revision: form.revision,
          })
        : api.createTrace(workspaceId, input, crypto.randomUUID()),
    onSuccess: (trace) => {
      client.setQueryData([...key, trace.id], trace);
      if (form === "new") {
        setSearch("");
        setKind(undefined);
        setAuthor(undefined);
        setSessionId(undefined);
        setStatus("active");
      }
      setForm(undefined);
      onSelect(trace.id);
      void refresh();
    },
  });
  function select(id: string | undefined) {
    save.reset();
    setForm(undefined);
    onSelect(id);
  }
  return (
    <KnowledgeFrame
      title="Timeline"
      description="Registros de trabalho do workspace."
      actions={
        !readOnly && (
          <button
            type="button"
            className="action primary"
            onClick={() => {
              save.reset();
              setForm("new");
            }}
          >
            <Plus /> Novo registro
          </button>
        )
      }
      controls={
        <>
          <label className="board-search">
            <Search />
            <input
              type="search"
              value={search}
              maxLength={200}
              aria-label="Buscar na timeline"
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder="Buscar na timeline"
            />
          </label>
          <KindPicker value={kind} onChange={setKind} all />
          <IdentityFilters
            workspaceId={workspaceId}
            actorId={author}
            sessionId={sessionId}
            onActor={setAuthor}
            onSession={setSessionId}
          />
          <label className="field">
            Registros
            <select
              value={status}
              onChange={(event) => setStatus(event.currentTarget.value as NonNullable<TracePageQuery["status"]>)}
            >
              <option value="active">Ativos</option>
              <option value="archived">Arquivados</option>
              <option value="all">Todos</option>
            </select>
          </label>
        </>
      }
      list={
        <>
          <RequestError error={list.error} onRetry={list.refetch} />
          {list.isPending && (
            <p className="knowledge-empty muted" role="status">
              Carregando registros…
            </p>
          )}
          {list.isSuccess && !rows.length && <p className="knowledge-empty muted">Nenhum registro encontrado.</p>}
          <ul className="record-list" aria-label="Registros da timeline">
            {rows.map((row) => (
              <RecordRow
                key={row.id}
                title={row.title}
                selected={row.id === selected && !form}
                meta={`${row.actorName} · ${knowledgeDate.format(new Date(row.createdAt))}${row.sessionId ? ` · Sessão ${row.sessionId.slice(0, 8)}` : ""}`}
                badge={<TraceKindBadge kind={row.kind} />}
                onClick={() => select(row.id)}
              />
            ))}
          </ul>
          <LoadMore
            available={list.hasNextPage}
            loading={list.isFetchingNextPage}
            onClick={list.fetchNextPage}
            automatic={!list.isFetching && !list.isFetchNextPageError}
            label="Carregar mais registros"
          />
        </>
      }
      detail={
        form ? (
          <TraceForm
            key={form === "new" ? "new" : form.id}
            initial={form === "new" ? undefined : form}
            workspaceId={workspaceId}
            actorId={actorId}
            busy={save.isPending}
            error={save.error}
            onSubmit={(input) => save.mutate(input)}
            onCancel={() => setForm(undefined)}
          />
        ) : selected ? (
          <TraceDetail
            key={selected}
            workspaceId={workspaceId}
            id={selected}
            actorId={actorId}
            readOnly={readOnly}
            onEdit={(trace) => {
              save.reset();
              setForm(trace);
            }}
            onClose={() => select(undefined)}
          />
        ) : undefined
      }
    />
  );
}

function TraceForm({
  initial,
  workspaceId,
  actorId,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  initial?: Trace | undefined;
  workspaceId: string;
  actorId: string;
  busy: boolean;
  error: unknown;
  onSubmit: (input: CreateTrace) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<TraceKind>(initial?.kind ?? "discovery");
  const [sessionId, setSessionId] = useState<string>();
  const [references, setReferences] = useState<ReferenceView[]>(initial?.referenceViews ?? []);
  return (
    <form
      className="stack knowledge-entry"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        onSubmit({
          kind,
          title: String(values.get("title")),
          body: String(values.get("body")),
          ...(sessionId ? { sessionId } : {}),
          references: references.map(({ id, kind }) => ({ id, kind })),
        });
      }}
    >
      <div className="section-heading">
        <h3>{initial ? "Editar registro" : "Novo registro"}</h3>
        <IconButton label="Cancelar edição do registro" onClick={onCancel}>
          <X />
        </IconButton>
      </div>
      <label className="field">
        Título
        <input name="title" required maxLength={200} defaultValue={initial?.title} autoFocus />
      </label>
      <KindPicker value={kind} onChange={(value) => setKind(value ?? "discovery")} />
      {!initial && (
        <IdentityFilters
          workspaceId={workspaceId}
          sessionId={sessionId}
          onSession={setSessionId}
          onlySessionOf={actorId}
        />
      )}
      <label className="field">
        Registro
        <textarea name="body" required maxLength={32_000} rows={7} defaultValue={initial?.body} />
      </label>
      <References
        items={references}
        navigable={false}
        onRemove={(ref) =>
          setReferences((current) => current.filter((item) => item.id !== ref.id || item.kind !== ref.kind))
        }
      />
      <div className="row">
        <ReferencePicker
          workspaceId={workspaceId}
          excluded={
            initial
              ? [...references, { kind: "trace", id: initial.id, title: initial.title, archived: false }]
              : references
          }
          onSelect={(ref) => setReferences((current) => [...current, ref])}
        />
        <button type="submit" className="action primary" disabled={busy}>
          Salvar registro
        </button>
      </div>
      <RequestError error={error} />
    </form>
  );
}

function TraceDetail({
  workspaceId,
  id,
  actorId,
  readOnly,
  onEdit,
  onClose,
}: {
  workspaceId: string;
  id: string;
  actorId: string;
  readOnly: boolean;
  onEdit: (trace: Trace) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const key = ["knowledge", workspaceId, "timeline", id];
  const [history, setHistory] = useState(false);
  const detail = useQuery({ queryKey: key, queryFn: ({ signal }) => api.trace(workspaceId, id, signal) });
  const archive = useMutation({
    mutationFn: (entry: Trace) => api.archiveTrace(workspaceId, id, entry.revision, !entry.archivedAt),
    onSuccess: (entry) => {
      client.setQueryData(key, entry);
      void client.invalidateQueries({ queryKey: ["knowledge", workspaceId] });
    },
  });
  const entry = detail.data;
  return (
    <article className="knowledge-entry stack">
      <div className="section-heading">
        {entry ? <TraceKindBadge kind={entry.kind} /> : <span>Registro</span>}
        <div className="row">
          {entry && (
            <Menu
              trigger={
                <IconButton label="Ações do registro">
                  <Ellipsis />
                </IconButton>
              }
            >
              {!readOnly && !entry.archivedAt && (
                <MenuItem icon={<Pencil />} onSelect={() => onEdit(entry)}>
                  Editar registro
                </MenuItem>
              )}
              {!readOnly && (
                <MenuItem
                  icon={entry.archivedAt ? <RotateCcw /> : <Archive />}
                  danger={!entry.archivedAt}
                  disabled={archive.isPending}
                  onSelect={() => archive.mutate(entry)}
                >
                  {entry.archivedAt ? "Restaurar registro" : "Arquivar registro"}
                </MenuItem>
              )}
              <MenuItem icon={<GitBranch />} onSelect={() => setHistory(!history)}>
                {history ? "Ocultar revisões" : "Ver revisões"}
              </MenuItem>
            </Menu>
          )}
          <IconButton label="Fechar registro" onClick={onClose}>
            <X />
          </IconButton>
        </div>
      </div>
      <RequestError
        error={detail.error ?? archive.error}
        onRetry={async () => {
          archive.reset();
          await detail.refetch();
        }}
      />
      {detail.isPending && (
        <p className="muted" role="status">
          Carregando registro…
        </p>
      )}
      {entry && (
        <>
          <h3>{entry.title}</h3>
          <p className="muted">
            {entry.actorName}
            {entry.actorId === actorId ? " (você)" : ""} · {knowledgeDate.format(new Date(entry.createdAt))}
            {entry.sessionId && <span title={entry.sessionId}> · Sessão {entry.sessionId.slice(0, 8)}</span>}
            {entry.archivedAt ? " · Arquivado" : ""}
          </p>
          <p className="knowledge-text">{entry.body}</p>
          <References items={entry.referenceViews} />
          {history && <TraceHistory workspaceId={workspaceId} id={id} />}
        </>
      )}
    </article>
  );
}

function TraceHistory({ workspaceId, id }: { workspaceId: string; id: string }) {
  const page = useSequencePage(["knowledge", workspaceId, "timeline", id, "revisions"], (before, signal) =>
    api.traceRevisions(workspaceId, id, before, signal),
  );
  return (
    <section className="stack trace-history">
      <h4>Revisões do registro</h4>
      <RequestError error={page.error} onRetry={page.refetch} />
      {page.isPending && (
        <p className="muted" role="status">
          Carregando revisões…
        </p>
      )}
      {page.data?.pages
        .flatMap(({ items }) => items)
        .map((revision) => (
          <details key={revision.revision}>
            <summary>
              Revisão {revision.revision} · {revision.editorName} ·{" "}
              {knowledgeDate.format(new Date(revision.recordedAt))}
              {revision.archivedAt && " · Arquivado"}
            </summary>
            <div className="stack">
              <strong>{revision.title}</strong>
              <p className="knowledge-text">{revision.body}</p>
              <References items={revision.referenceViews} />
            </div>
          </details>
        ))}
      <LoadMore available={page.hasNextPage} loading={page.isFetchingNextPage} onClick={page.fetchNextPage} />
    </section>
  );
}
