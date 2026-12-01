import type { CardAddress } from "@agent-trace/contracts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { api } from "../../lib/api";
import { LoadMore, RequestError } from "../workspaces/Feedback";

const verbs: Record<string, string> = {
  "card.created": "criou o cartão",
  "card.duplicated": "duplicou o cartão",
  "card.updated": "renomeou o cartão",
  "card.moved": "moveu o cartão",
  "card.reordered": "reordenou o cartão",
  "card.completion_changed": "alterou a conclusão",
  "card.archived": "arquivou o cartão",
  "card.restored": "restaurou o cartão",
  "card.description.set": "editou a descrição",
  "card.description.block.replace": "editou um bloco da descrição",
  "card.dates.set": "alterou as datas",
  "card.cover.set": "alterou a capa",
  "card.label.set": "atualizou as etiquetas",
  "card.field.set": "atualizou um campo personalizado",
  "card.checklist.create": "adicionou um checklist",
  "card.checklist.edit": "renomeou um checklist",
  "card.checklist.archive": "mudou a visibilidade de um checklist",
  "card.checklistItem.create": "adicionou um item de checklist",
  "card.checklistItem.edit": "atualizou um item de checklist",
  "card.checklistItem.move": "reordenou um item de checklist",
  "card.checklistItem.archive": "mudou a visibilidade de um item",
  "card.comment.create": "publicou um comentário",
  "card.comment.edit": "editou um comentário",
  "card.comment.archive": "mudou a visibilidade de um comentário",
  "card.dependency.create": "vinculou outro cartão",
  "card.dependency.archive": "mudou a visibilidade de uma dependência",
  "card.attachment_created": "enviou um anexo",
  "card.artifact.set": "atualizou uma referência de artefato",
  "card.attachment.archive": "mudou a visibilidade de um anexo",
};

const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeStyle: "short" });

export function CardActivity({ address }: { address: CardAddress }) {
  const activity = useInfiniteQuery({
    queryKey: ["kanban", address.workspaceId, "activity", address.cardId],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam, signal }) => api.cardActivity(address, pageParam ?? undefined, signal),
    getNextPageParam: (last) => last.nextCursor,
  });
  const entries = activity.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <RequestError error={activity.error} onRetry={activity.refetch} />
      {activity.isPending && (
        <p className="muted" role="status">
          Carregando histórico…
        </p>
      )}
      {activity.isSuccess && !entries.length && <p className="muted">Nenhuma atividade registrada.</p>}
      <ol className="activity-feed">
        {entries.map((entry) => (
          <li key={entry.eventId}>
            <span className="activity-icon">
              <Activity />
            </span>
            <span>
              <strong>{entry.actorName}</strong> {verbs[entry.type] ?? "atualizou o cartão"}.
            </span>
            <time dateTime={entry.occurredAt}>{date.format(new Date(entry.occurredAt))}</time>
          </li>
        ))}
      </ol>
      <LoadMore
        available={activity.hasNextPage}
        loading={activity.isFetchingNextPage}
        onClick={activity.fetchNextPage}
      />
    </>
  );
}
