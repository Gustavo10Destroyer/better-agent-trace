import type { Actor, CardDetails, KanbanCard } from "@agent-trace/contracts";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { LoadMore, RequestError } from "../workspaces/Feedback";
import type { ChangeCard } from "./DescriptionEditor";

type Comment = CardDetails["comments"][number];

export function CommentsSection({
  data,
  change,
  actorId,
  archived,
  disabled,
  readOnly,
}: {
  data: CardDetails;
  change: ChangeCard;
  actorId: string;
  archived: boolean;
  disabled: boolean;
  readOnly: boolean;
}) {
  const [edit, setEdit] = useState<{ id: string; revision: number }>();
  const actors = useCursorPage(["actors", "mentions"], (cursor, signal) => api.actors({ cursor }, signal));
  const choices = actors.data?.pages.flatMap((page) => page.items) ?? [];
  const comments = data.comments.filter((comment) => archived || !comment.archivedAt);

  return (
    <div className="stack">
      {comments.length === 0 && <p className="muted">Nenhum comentário.</p>}
      {comments.map((comment) => (
        <article className="card-subpanel stack" key={comment.id}>
          <div className="section-heading">
            <strong>{comment.actorName}</strong>
            <time className="muted" dateTime={comment.createdAt}>
              {new Date(comment.createdAt).toLocaleString("pt-BR")}
            </time>
          </div>
          {comment.archivedAt && <p className="muted">Arquivado</p>}
          {edit?.id === comment.id && !readOnly ? (
            <CommentForm
              comment={comment}
              actors={choices}
              disabled={disabled}
              onSubmit={async (body, mentionIds) => {
                const ok = await change(
                  { type: "comment.edit", commentId: comment.id, body, mentionIds },
                  edit.revision,
                );
                if (ok) setEdit(undefined);
                return ok;
              }}
            />
          ) : (
            <>
              <p className="card-comment-body">{comment.body}</p>
              {comment.mentions.length > 0 && (
                <ul className="row card-mentions" aria-label="Menções">
                  {comment.mentions.map(({ id, name }) => (
                    <li key={id}>@{name}</li>
                  ))}
                </ul>
              )}
            </>
          )}
          {!readOnly && (
            <div className="row">
              {!comment.archivedAt && comment.actorId === actorId && (
                <button
                  type="button"
                  className="action quiet"
                  onClick={() =>
                    setEdit(edit?.id === comment.id ? undefined : { id: comment.id, revision: data.card.revision })
                  }
                >
                  {edit?.id === comment.id ? "Cancelar edição" : "Editar comentário"}
                </button>
              )}
              <button
                type="button"
                className="action quiet"
                disabled={disabled}
                onClick={() =>
                  void change({
                    type: "comment.archive",
                    commentId: comment.id,
                    archived: !comment.archivedAt,
                  })
                }
              >
                {comment.archivedAt ? "Restaurar comentário" : "Arquivar comentário"}
              </button>
            </div>
          )}
        </article>
      ))}
      {!readOnly && (
        <CommentForm
          actors={choices}
          disabled={disabled}
          onSubmit={(body, mentionIds) => change({ type: "comment.create", body, mentionIds })}
        />
      )}
      <RequestError error={actors.error} onRetry={actors.refetch} />
      <LoadMore available={actors.hasNextPage} loading={actors.isFetchingNextPage} onClick={actors.fetchNextPage} />
    </div>
  );
}

function CommentForm({
  comment,
  actors,
  disabled,
  onSubmit,
}: {
  comment?: Comment;
  actors: Actor[];
  disabled: boolean;
  onSubmit: (body: string, mentionIds: string[]) => Promise<boolean>;
}) {
  const [mentions, setMentions] = useState(comment?.mentionIds ?? []);
  return (
    <form
      className="stack"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const body = String(new FormData(form).get("body")).trim();
        if (body && (await onSubmit(body, mentions))) {
          form.reset();
          setMentions([]);
        }
      }}
    >
      <label className="field">
        {comment ? "Editar texto do comentário" : "Novo comentário"}
        <textarea name="body" defaultValue={comment?.body ?? ""} rows={3} required maxLength={20_000} />
      </label>
      {actors.length > 0 && (
        <label className="field">
          Mencionar participantes
          <select
            multiple
            value={mentions.filter((id) => actors.some((actor) => actor.id === id))}
            onChange={(event) => {
              const visible = Array.from(event.currentTarget.selectedOptions, (option) => option.value);
              setMentions([...mentions.filter((id) => !actors.some((actor) => actor.id === id)), ...visible]);
            }}
          >
            {actors.map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actor.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button className="action secondary" disabled={disabled}>
        {comment ? "Salvar comentário" : "Publicar comentário"}
      </button>
    </form>
  );
}

export function DependencySection({
  data,
  cards,
  change,
  archived,
  readOnly,
  disabled,
}: {
  data: CardDetails;
  cards: KanbanCard[];
  change: ChangeCard;
  archived: boolean;
  readOnly: boolean;
  disabled: boolean;
}) {
  const targets = cards.filter((card) => card.id !== data.card.id);
  const relationships = data.dependencies.filter((dependency) => archived || !dependency.archivedAt);
  return (
    <div className="stack">
      {relationships.length === 0 && <p className="muted">Nenhuma dependência.</p>}
      <ul className="resource-list">
        {relationships.map((dependency) => (
          <li key={dependency.id}>
            <span>
              {dependency.relationship === "blocks" ? "Bloqueia" : "Relacionado a"}{" "}
              <strong>{dependency.targetTitle}</strong>
              {dependency.archivedAt && <span className="resource-meta">Arquivada</span>}
            </span>
            {!readOnly && (
              <button
                className="action quiet"
                type="button"
                disabled={disabled}
                onClick={() =>
                  void change({
                    type: "dependency.archive",
                    dependencyId: dependency.id,
                    archived: !dependency.archivedAt,
                  })
                }
              >
                {dependency.archivedAt ? "Restaurar relação" : "Arquivar relação"}
              </button>
            )}
          </li>
        ))}
      </ul>
      {!readOnly && targets.length > 0 && (
        <form
          className="inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            void change({
              type: "dependency.create",
              targetId: String(values.get("target")),
              relationship: values.get("relationship") === "blocks" ? "blocks" : "relates",
            });
          }}
        >
          <label className="field">
            Cartão relacionado
            <select name="target" required>
              {targets.map((target) => (
                <option key={target.id} value={target.id}>
                  {target.title}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Relação
            <select name="relationship">
              <option value="blocks">Bloqueia</option>
              <option value="relates">Relacionado a</option>
            </select>
          </label>
          <button className="action secondary" disabled={disabled}>
            Vincular cartão
          </button>
        </form>
      )}
    </div>
  );
}
