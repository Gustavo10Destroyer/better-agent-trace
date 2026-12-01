import { Archive, AtSign, Ellipsis, Pencil, RotateCcw, Send } from "lucide-react";
import { IconButton, Menu, MenuItem, Popover } from "../../ui/primitives";
import type { Actor, CardDetails, KanbanCard } from "@agent-trace/contracts";
import { useState } from "react";
import { api, useCursorPage } from "../../lib/api";
import { RequestError } from "../workspaces/Feedback";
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
    <div className="comments-list">
      {comments.length === 0 && readOnly && <p className="muted">Nenhum comentário.</p>}
      {comments.map((comment) => (
        <article className="card-comment stack" key={comment.id}>
          <div className="comment-header">
            <span className="avatar-avatar" aria-hidden="true">
              {Array.from(comment.actorName)[0]?.toLocaleUpperCase("pt-BR")}
            </span>
            <strong>{comment.actorName}</strong>
            <time className="muted" dateTime={comment.createdAt}>
              {new Intl.DateTimeFormat("pt-BR", {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              }).format(new Date(comment.createdAt))}
            </time>
            {!readOnly && (
              <Menu
                trigger={
                  <IconButton label={`Ações do comentário de ${comment.actorName}`}>
                    <Ellipsis />
                  </IconButton>
                }
              >
                {!comment.archivedAt && comment.actorId === actorId && (
                  <MenuItem
                    icon={<Pencil />}
                    onSelect={() =>
                      setEdit(edit?.id === comment.id ? undefined : { id: comment.id, revision: data.card.revision })
                    }
                  >
                    {edit?.id === comment.id ? "Cancelar edição" : "Editar comentário"}
                  </MenuItem>
                )}
                <MenuItem
                  icon={comment.archivedAt ? <RotateCcw /> : <Archive />}
                  danger={!comment.archivedAt}
                  disabled={disabled}
                  onSelect={() =>
                    void change({ type: "comment.archive", commentId: comment.id, archived: !comment.archivedAt })
                  }
                >
                  {comment.archivedAt ? "Restaurar comentário" : "Arquivar comentário"}
                </MenuItem>
              </Menu>
            )}
          </div>
          {comment.archivedAt && <p className="muted">Arquivado</p>}
          {edit?.id === comment.id && !readOnly ? (
            <CommentForm
              comment={comment}
              actors={choices}
              disabled={disabled}
              more={actors.hasNextPage ? actors.fetchNextPage : undefined}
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
        </article>
      ))}
      {!readOnly && (
        <CommentForm
          actors={choices}
          disabled={disabled}
          more={actors.hasNextPage ? actors.fetchNextPage : undefined}
          onSubmit={(body, mentionIds) => change({ type: "comment.create", body, mentionIds })}
        />
      )}
      <RequestError error={actors.error} onRetry={actors.refetch} />
    </div>
  );
}

function CommentForm({
  comment,
  actors,
  disabled,
  onSubmit,
  more,
}: {
  comment?: Comment;
  more?: (() => unknown) | undefined;
  actors: Actor[];
  disabled: boolean;
  onSubmit: (body: string, mentionIds: string[]) => Promise<boolean>;
}) {
  const [mentions, setMentions] = useState(comment?.mentionIds ?? []);
  return (
    <form
      className="comment-composer"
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
      <textarea
        name="body"
        aria-label={comment ? "Editar texto do comentário" : "Novo comentário"}
        placeholder="Escreva um comentário…"
        defaultValue={comment?.body ?? ""}
        rows={2}
        required
        maxLength={20_000}
      />
      <div className="comment-tools">
        {actors.length > 0 && (
          <Popover
            label="Mencionar participantes"
            trigger={
              <IconButton label="Mencionar participantes">
                <AtSign />
              </IconButton>
            }
          >
            <div className="stack mention-picker">
              {actors.map((actor) => (
                <label className="card-check" key={actor.id}>
                  <input
                    type="checkbox"
                    checked={mentions.includes(actor.id)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setMentions((current) =>
                        checked ? [...current, actor.id] : current.filter((id) => id !== actor.id),
                      );
                    }}
                  />
                  {actor.name}
                </label>
              ))}
              {more && (
                <button type="button" className="action quiet" onClick={() => void more()}>
                  Carregar mais
                </button>
              )}
            </div>
          </Popover>
        )}
        {mentions.length > 0 && (
          <span className="muted">
            {mentions.length} {mentions.length === 1 ? "menção" : "menções"}
          </span>
        )}
        <button className="action secondary" disabled={disabled}>
          <Send /> {comment ? "Salvar comentário" : "Publicar comentário"}
        </button>
      </div>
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
    <div className="stack dependency-editor">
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
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled) return;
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
          <button className="action secondary" aria-disabled={disabled}>
            Vincular cartão
          </button>
        </form>
      )}
    </div>
  );
}
