import type { KanbanItem, KanbanSnapshot } from "@agent-trace/contracts";

export type MoveTarget = { item: KanbanItem; beforeId: string | null; destinationListId?: string | undefined };

function placeBefore<T>(items: T[], item: T, beforeId: string | null, getId: (item: T) => string) {
  const remaining = items.filter((entry) => getId(entry) !== getId(item));
  const index = remaining.findIndex((entry) => getId(entry) === beforeId);
  remaining.splice(index === -1 ? remaining.length : index, 0, item);
  return remaining;
}

export function optimisticMove(
  snapshot: KanbanSnapshot,
  { item, beforeId, destinationListId }: MoveTarget,
): KanbanSnapshot {
  if (item.kind === "board") {
    const board = snapshot.boards.find(({ id }) => id === item.id);
    return board ? { ...snapshot, boards: placeBefore(snapshot.boards, board, beforeId, ({ id }) => id) } : snapshot;
  }
  if (item.kind === "list") {
    const lane = snapshot.lanes.find(({ list }) => list.id === item.id);
    return lane ? { ...snapshot, lanes: placeBefore(snapshot.lanes, lane, beforeId, ({ list }) => list.id) } : snapshot;
  }
  const destination = destinationListId ?? item.parentId;
  const source = snapshot.lanes.find(({ cards }) => cards.some(({ id }) => id === item.id));
  const card = source?.cards.find(({ id }) => id === item.id);
  if (!card || !snapshot.lanes.some(({ list }) => list.id === destination)) return snapshot;
  return {
    ...snapshot,
    lanes: snapshot.lanes.map((lane) => {
      if (lane.list.id === destination) {
        return {
          ...lane,
          cards: placeBefore(lane.cards, { ...card, parentId: destination }, beforeId, ({ id }) => id),
        };
      }
      return lane === source ? { ...lane, cards: lane.cards.filter(({ id }) => id !== item.id) } : lane;
    }),
  };
}
