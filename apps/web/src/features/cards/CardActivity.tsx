import type { CardAddress } from "@agent-trace/contracts";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { api } from "../../lib/api";
import { activityVerb } from "../../lib/activity-verbs";
import { LoadMore, RequestError } from "../workspaces/Feedback";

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
              <strong>{entry.actorName}</strong> {activityVerb(entry.type) ?? "atualizou o cartão"}.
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
