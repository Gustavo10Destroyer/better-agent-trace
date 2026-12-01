import type { KanbanCard, KanbanList } from "@agent-trace/contracts";
import { CalendarDays, CalendarRange, CheckSquare, Link2, MessageSquare, Paperclip } from "lucide-react";
import { api } from "../../lib/api";
import { calendarDay } from "../../lib/calendar-day";

export function CardCover({ card, list }: { card: KanbanCard; list: KanbanList }) {
  const cover = card.preview?.cover;
  if (cover?.kind === "color")
    return (
      <div
        className="kanban-cover color-cover"
        role="img"
        style={{ backgroundColor: cover.color }}
        aria-label="Capa de cor"
      />
    );
  if (cover?.kind !== "image") return null;
  return (
    <img
      className="kanban-cover"
      alt="Capa do cartão"
      loading="lazy"
      src={api.attachmentUrl(
        { workspaceId: card.workspaceId, boardId: list.parentId, cardId: card.id },
        cover.attachmentId,
        true,
      )}
    />
  );
}

const metrics = [
  ["comments", MessageSquare, "comentários"],
  ["attachments", Paperclip, "anexos"],
  ["dependencies", Link2, "dependências"],
] as const;

export function CardBadge({ card }: { card: KanbanCard }) {
  const summary = card.preview;
  if (!summary) return null;
  const { labels, startDate, dueDate, progress, counts } = summary;
  return (
    <>
      {labels.length > 0 && (
        <div className="card-labels">
          {labels.map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
        </div>
      )}
      {(startDate || dueDate || progress.total > 0 || metrics.some(([key]) => counts?.[key])) && (
        <div className="card-indicators">
          {startDate && (
            <span title={`Início: ${formatDate(startDate, true)}`}>
              <CalendarRange />
              <time dateTime={startDate}>{formatDate(startDate)}</time>
            </span>
          )}
          {dueDate && (
            <span
              data-overdue={!card.completed && dueDate < calendarDay()}
              title={`Vencimento: ${formatDate(dueDate, true)}`}
            >
              <CalendarDays />
              <time dateTime={dueDate}>{formatDate(dueDate)}</time>
            </span>
          )}
          {progress.total > 0 && (
            <span
              role="img"
              data-done={progress.completed === progress.total}
              title="Itens de checklist concluídos"
              aria-label={`${progress.completed} de ${progress.total} itens concluídos`}
            >
              <CheckSquare /> {progress.completed}/{progress.total}
            </span>
          )}
          {metrics.map(([key, Icon, label]) =>
            counts?.[key] ? (
              <span key={key} role="img" title={label} aria-label={`${counts[key]} ${label}`}>
                <Icon />
                {counts[key]}
              </span>
            ) : null,
          )}
        </div>
      )}
    </>
  );
}

export function LabelChip({ label }: { label: { title: string; color: string } }) {
  return (
    <span className="card-badge" style={{ backgroundColor: `color-mix(in srgb, ${label.color} 13%, var(--surface))` }}>
      <span className="card-label-dot" style={{ backgroundColor: label.color }} aria-hidden="true" />
      {label.title}
    </span>
  );
}

export function formatDate(date: string, full = false) {
  const [year, month, day] = date.split("-");
  return full ? `${day}/${month}/${year}` : `${day}/${month}`;
}
