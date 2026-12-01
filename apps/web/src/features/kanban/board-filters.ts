import type { KanbanCard } from "@agent-trace/contracts";
import { calendarDay } from "../../lib/calendar-day";

export const dueOptions = {
  all: "Qualquer prazo",
  overdue: "Atrasados",
  today: "Vencem hoje",
  upcoming: "Próximos 7 dias",
  none: "Sem vencimento",
};

export const contentOptions = {
  checklist: "Itens de checklist pendentes",
  attachments: "Anexos",
  comments: "Comentários",
  dependencies: "Dependências",
};

type ContentFilter = keyof typeof contentOptions;

export type BoardFilters = {
  completion: "all" | "open" | "done";
  labelId: string;
  due: keyof typeof dueOptions;
  content: ContentFilter[];
};

export const emptyBoardFilters: BoardFilters = { completion: "all", labelId: "", due: "all", content: [] };

export function countBoardFilters({ completion, labelId, due, content }: BoardFilters) {
  return Number(completion !== "all") + Number(Boolean(labelId)) + Number(due !== "all") + content.length;
}

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("pt-BR");

export function boardCardPredicate(search: string, filters: BoardFilters) {
  const term = normalize(search);
  const now = new Date();
  const today = calendarDay(now);
  now.setDate(now.getDate() + 7);
  const nextWeek = calendarDay(now);

  return ({ id, title, completed, preview }: KanbanCard) => {
    if (
      term &&
      !normalize(title).includes(term) &&
      !id.startsWith(term) &&
      !preview?.labels.some((label) => normalize(label.title).includes(term))
    ) {
      return false;
    }
    if (filters.completion !== "all" && completed !== (filters.completion === "done")) return false;
    if (filters.labelId && !preview?.labels.some((label) => label.id === filters.labelId)) return false;

    const due = preview?.dueDate;
    if (filters.due === "none" && due) return false;
    if (filters.due === "overdue" && (!due || due >= today || completed)) return false;
    if (filters.due === "today" && due !== today) return false;
    if (filters.due === "upcoming" && (!due || due <= today || due > nextWeek)) return false;

    return filters.content.every((key) =>
      key === "checklist"
        ? preview && preview.progress.completed < preview.progress.total
        : Boolean(preview?.counts?.[key]),
    );
  };
}
