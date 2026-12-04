import type { ReferenceKind, ReferenceView } from "@agent-trace/contracts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ArrowUpRight, Boxes, FileText, Layers3, Link2, Plus, Search, X } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import type { ReactNode } from "react";
import { api, useCursorPage } from "../../lib/api";
import { IconButton, Popover } from "../../ui/primitives";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import { useReferenceNavigation } from "./navigation";

export const knowledgeDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" });
const referenceKinds = {
  card: { label: "Cartão", Icon: Layers3 },
  trace: { label: "Registro", Icon: FileText },
  artifact: { label: "Artefato", Icon: Boxes },
};

export function useSequencePage<T>(
  key: readonly unknown[],
  fetchPage: (before: number | undefined, signal: AbortSignal) => Promise<{ items: T[]; nextCursor: number | null }>,
) {
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) => fetchPage(pageParam ?? undefined, signal),
    getNextPageParam: ({ nextCursor }) => nextCursor,
  });
}

export function KnowledgeFrame({
  title,
  description,
  actions,
  controls,
  list,
  detail,
}: {
  title: string;
  description: string;
  actions?: ReactNode;
  controls?: ReactNode;
  list: ReactNode;
  detail?: ReactNode;
}) {
  const id = useId();
  return (
    <section className="knowledge-view" aria-labelledby={id}>
      <header className="knowledge-heading">
        <div>
          <h2 id={id}>{title}</h2>
          <p className="muted">{description}</p>
        </div>
        {actions && <div className="row">{actions}</div>}
      </header>
      {controls && <div className="knowledge-toolbar">{controls}</div>}
      <div className="knowledge-grid" data-detail={Boolean(detail)}>
        <div className="knowledge-list">{list}</div>
        {detail && <div className="knowledge-detail">{detail}</div>}
      </div>
    </section>
  );
}

export function RecordRow({
  title,
  meta,
  selected,
  badge,
  onClick,
}: {
  title: string;
  meta: string;
  selected?: boolean | undefined;
  badge?: ReactNode;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="record-row"
        data-selected={selected}
        aria-current={selected ? "true" : undefined}
        onClick={onClick}
      >
        <span className="record-main">
          <strong>{title}</strong>
          <span className="muted">{meta}</span>
        </span>
        {badge}
        <ArrowUpRight aria-hidden="true" />
      </button>
    </li>
  );
}

export function References({
  items,
  onRemove,
  beforeOpen,
  navigable = true,
}: {
  items: ReferenceView[];
  onRemove?: (reference: ReferenceView) => void;
  beforeOpen?: () => void;
  navigable?: boolean;
}) {
  const open = useReferenceNavigation();
  if (!items.length) return null;
  return (
    <ul className="knowledge-references" aria-label="Referências">
      {items.map((item) => {
        const { Icon, label } = referenceKinds[item.kind];
        const content = (
          <>
            <Icon /> <span className="sr-only">{label} </span>
            <span>{item.title}</span>
            {item.archived && <span className="muted">Arquivado</span>}
          </>
        );
        return (
          <li key={`${item.kind}:${item.id}`}>
            {navigable ? (
              <button
                type="button"
                className="reference-chip"
                title={item.title}
                onClick={() => {
                  beforeOpen?.();
                  open(item);
                }}
              >
                {content}
              </button>
            ) : (
              <span className="reference-chip">{content}</span>
            )}
            {onRemove && (
              <IconButton label={`Remover referência ${item.title}`} onClick={() => onRemove(item)}>
                <X />
              </IconButton>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function ReferencePicker({
  workspaceId,
  kinds = ["card", "trace", "artifact"],
  onSelect,
  excluded,
  disabled,
}: {
  workspaceId: string;
  kinds?: ReferenceKind[];
  onSelect: (reference: ReferenceView) => void;
  excluded: ReferenceView[];
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label="Vincular referência"
      trigger={
        <button type="button" className="action secondary" disabled={disabled || excluded.length >= 50}>
          <Link2 /> Vincular referência
        </button>
      }
    >
      <ReferenceChoices
        workspaceId={workspaceId}
        kinds={kinds}
        excluded={excluded}
        onSelect={(reference) => {
          onSelect(reference);
          setOpen(false);
        }}
      />
    </Popover>
  );
}

function ReferenceChoices({
  workspaceId,
  kinds,
  excluded,
  onSelect,
}: {
  workspaceId: string;
  kinds: ReferenceKind[];
  excluded: ReferenceView[];
  onSelect: (item: ReferenceView) => void;
}) {
  const [kind, setKind] = useState(kinds[0] ?? "card");
  const [query, setQuery] = useState("");
  const search = useDeferredValue(query.trim()) || undefined;
  const page = useCursorPage(["knowledge", workspaceId, "references", kind, search], (cursor, signal) =>
    api.references(workspaceId, { kind, search, cursor, limit: 25 }, signal),
  );
  const items =
    page.data?.pages
      .flatMap((entry) => entry.items)
      .filter((item) => !excluded.some((existing) => existing.id === item.id && existing.kind === item.kind)) ?? [];
  return (
    <div className="stack reference-picker">
      {kinds.length > 1 && (
        <label className="field">
          Tipo de referência
          <select value={kind} onChange={(event) => setKind(event.currentTarget.value as ReferenceKind)}>
            {kinds.map((value) => (
              <option key={value} value={value}>
                {referenceKinds[value].label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="board-search">
        <Search />
        <input
          type="search"
          autoFocus
          aria-label="Buscar referências"
          value={query}
          maxLength={200}
          placeholder="Buscar referências"
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </label>
      <RequestError error={page.error} onRetry={page.refetch} />
      {page.isPending && (
        <p className="muted" role="status">
          Carregando referências…
        </p>
      )}
      {page.isSuccess && !items.length && <p className="muted">Nenhuma referência disponível.</p>}
      <ul className="reference-options">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => onSelect(item)}>
              <Plus />
              <span>
                {item.title}
                {item.boardTitle && <small>{item.boardTitle}</small>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <LoadMore available={page.hasNextPage} loading={page.isFetchingNextPage} onClick={page.fetchNextPage} />
    </div>
  );
}

export function IdentityFilters({
  workspaceId,
  actorId,
  sessionId,
  onActor,
  onSession,
  onlySessionOf,
}: {
  workspaceId: string;
  actorId?: string | undefined;
  sessionId?: string | undefined;
  onActor?: (value: string | undefined) => void;
  onSession: (value: string | undefined) => void;
  onlySessionOf?: string;
}) {
  const actors = useCursorPage(["actors", "knowledge"], (cursor, signal) => api.actors({ cursor }, signal));
  const sessionOwner = onlySessionOf ?? actorId;
  const sessions = useCursorPage(["workspace", workspaceId, "sessions", "choices", sessionOwner], (cursor, signal) =>
    api.sessions(workspaceId, { cursor, actorId: sessionOwner }, signal),
  );
  const actorChoices = actors.data?.pages.flatMap(({ items }) => items) ?? [];
  const sessionChoices = sessions.data?.pages.flatMap(({ items }) => items) ?? [];
  return (
    <div className="identity-filters">
      {onActor && (
        <div className="filter-control">
          <label className="field">
            Autor
            <select
              value={actorId ?? ""}
              onChange={(event) => {
                onActor(event.currentTarget.value || undefined);
                onSession(undefined);
              }}
            >
              <option value="">Todos os autores</option>
              {actorId && !actorChoices.some((entry) => entry.id === actorId) && (
                <option value={actorId}>Autor · {actorId.slice(0, 6)}</option>
              )}
              {actorChoices.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name} · {entry.id.slice(0, 6)}
                </option>
              ))}
            </select>
          </label>
          <LoadMore
            available={actors.hasNextPage}
            loading={actors.isFetchingNextPage}
            onClick={actors.fetchNextPage}
            label="Carregar mais autores"
          />
          <RequestError error={actors.error} onRetry={actors.refetch} />
        </div>
      )}
      <div className="filter-control">
        <label className="field">
          Sessão
          <select value={sessionId ?? ""} onChange={(event) => onSession(event.currentTarget.value || undefined)}>
            <option value="">{onlySessionOf ? "Sem sessão vinculada" : "Todas as sessões"}</option>
            {sessionChoices.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.actorName} · {knowledgeDate.format(new Date(entry.startedAt))} · {entry.id.slice(0, 8)}
                {entry.state === "ended" && " · Encerrada"}
              </option>
            ))}
          </select>
        </label>
        <LoadMore
          available={sessions.hasNextPage}
          loading={sessions.isFetchingNextPage}
          onClick={sessions.fetchNextPage}
          label="Carregar mais sessões"
        />
        <RequestError error={sessions.error} onRetry={sessions.refetch} />
      </div>
    </div>
  );
}
