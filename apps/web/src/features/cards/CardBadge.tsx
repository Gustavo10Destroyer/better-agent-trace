import type { KanbanCard, KanbanList } from "@agent-trace/contracts";
import { api } from "../../lib/api";

export function CardBadge({ card, list }: { card: KanbanCard; list: KanbanList }) {
  const summary = card.preview;
  if (!summary) return null;
  const address = { workspaceId: card.workspaceId, boardId: list.parentId, cardId: card.id };
  return (
    <div className="card-badges">
      {summary.cover?.kind === "color" && (
        <div className="kanban-cover" style={{ backgroundColor: summary.cover.color }} aria-label="Capa de cor" />
      )}
      {summary.cover?.kind === "image" && (
        <img
          className="kanban-cover"
          alt="Capa do cartão"
          loading="lazy"
          src={api.attachmentUrl(address, summary.cover.attachmentId, true)}
        />
      )}
      {(summary.labels.length > 0 || summary.dueDate || summary.startDate || summary.progress.total > 0) && (
        <div className="row card-badge-row">
          {summary.labels.map((label) => (
            <span className="card-badge" key={label.id}>
              <span className="card-label-dot" style={{ backgroundColor: label.color }} aria-hidden="true" />
              {label.title}
            </span>
          ))}
          {summary.startDate && (
            <span className="card-badge">
              Início <time dateTime={summary.startDate}>{formatDate(summary.startDate)}</time>
            </span>
          )}
          {summary.dueDate && (
            <span className="card-badge">
              Vence <time dateTime={summary.dueDate}>{formatDate(summary.dueDate)}</time>
            </span>
          )}
          {summary.progress.total > 0 && (
            <span
              className="card-badge"
              aria-label={`${summary.progress.completed} de ${summary.progress.total} itens concluídos`}
            >
              ✓ {summary.progress.completed}/{summary.progress.total}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function formatDate(date: string) {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}
