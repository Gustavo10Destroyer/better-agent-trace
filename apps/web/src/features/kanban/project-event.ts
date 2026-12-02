import type { EventEnvelope, KanbanCard, KanbanList, KanbanSnapshot } from "@agent-trace/contracts";

function text(event: EventEnvelope, key: string) {
  const value = event.payload[key];
  return typeof value === "string" ? value : undefined;
}

function count(event: EventEnvelope, key: string) {
  const value = event.payload[key];
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function flag(event: EventEnvelope, key: string) {
  const value = event.payload[key];
  return typeof value === "boolean" ? value : undefined;
}

function locateCard(snapshot: KanbanSnapshot, id: string) {
  for (const [laneIndex, lane] of snapshot.lanes.entries()) {
    const cardIndex = lane.cards.findIndex((card) => card.id === id);
    if (cardIndex >= 0) return { laneIndex, cardIndex };
  }
  return undefined;
}

function buildCard(event: EventEnvelope, base?: KanbanCard): KanbanCard | null {
  const parentId = text(event, "parentId");
  const title = text(event, "title");
  const revision = count(event, "revision");
  if (!parentId || !title || revision === undefined) return null;
  return {
    id: event.entityId,
    workspaceId: event.workspaceId,
    kind: "card",
    parentId,
    title,
    revision,
    completed: flag(event, "completed") ?? base?.completed ?? false,
    archivedAt: null,
    createdAt: base?.createdAt ?? event.occurredAt,
    updatedAt: event.occurredAt,
    ...(base?.preview ? { preview: base.preview } : {}),
  };
}

function buildList(event: EventEnvelope, base?: KanbanList): KanbanList | null {
  const parentId = text(event, "parentId");
  const title = text(event, "title");
  const revision = count(event, "revision");
  if (!parentId || !title || revision === undefined) return null;
  return {
    id: event.entityId,
    workspaceId: event.workspaceId,
    kind: "list",
    parentId,
    title,
    revision,
    completed: false,
    archivedAt: null,
    createdAt: base?.createdAt ?? event.occurredAt,
    updatedAt: event.occurredAt,
  };
}

function patchCard(card: KanbanCard, event: EventEnvelope): KanbanCard {
  const title = text(event, "title");
  const revision = count(event, "revision");
  const completed = flag(event, "completed");
  const parentId = text(event, "parentId");
  return {
    ...card,
    ...(title !== undefined ? { title } : {}),
    ...(revision !== undefined ? { revision } : {}),
    ...(completed !== undefined ? { completed } : {}),
    ...(parentId !== undefined ? { parentId } : {}),
    updatedAt: event.occurredAt,
  };
}

function patchList(list: KanbanList, event: EventEnvelope): KanbanList {
  const title = text(event, "title");
  const revision = count(event, "revision");
  return {
    ...list,
    ...(title !== undefined ? { title } : {}),
    ...(revision !== undefined ? { revision } : {}),
    updatedAt: event.occurredAt,
  };
}

function clone(snapshot: KanbanSnapshot): KanbanSnapshot {
  return {
    ...snapshot,
    lanes: snapshot.lanes.map((lane) => ({ list: { ...lane.list }, cards: lane.cards.map((card) => ({ ...card })) })),
  };
}

function placeCard(snapshot: KanbanSnapshot, card: KanbanCard, beforeId: string | undefined) {
  const destination = snapshot.lanes.find((lane) => lane.list.id === card.parentId);
  if (!destination) return false;
  const index = beforeId ? destination.cards.findIndex((item) => item.id === beforeId) : -1;
  if (index >= 0) destination.cards.splice(index, 0, card);
  else destination.cards.push(card);
  return true;
}

/**
 * Projects a kanban event onto a snapshot so the cursor can animate one event at a time.
 * Returns null when the event cannot be represented locally and the caller must refetch.
 */
export function projectKanbanEvent(snapshot: KanbanSnapshot, event: EventEnvelope): KanbanSnapshot | null {
  if (event.sequence <= snapshot.sequence) return snapshot;
  const next = clone(snapshot);
  next.sequence = event.sequence;

  switch (event.type) {
    case "card.created":
    case "card.duplicated": {
      if (locateCard(next, event.entityId)) return next;
      const card = buildCard(event);
      if (!card) return null;
      return placeCard(next, card, undefined) ? next : null;
    }
    case "card.moved": {
      const located = locateCard(next, event.entityId);
      if (!located) return null;
      const source = next.lanes[located.laneIndex];
      if (!source) return null;
      const [current] = source.cards.splice(located.cardIndex, 1);
      if (!current) return null;
      const card = patchCard(current, event);
      return placeCard(next, card, text(event, "beforeId")) ? next : null;
    }
    case "card.updated":
    case "card.completion_changed": {
      const located = locateCard(next, event.entityId);
      if (!located) return null;
      const lane = next.lanes[located.laneIndex];
      const existing = lane?.cards[located.cardIndex];
      if (!lane || !existing) return null;
      const card = patchCard(existing, event);
      if (card.parentId === lane.list.id) {
        lane.cards[located.cardIndex] = card;
        return next;
      }
      lane.cards.splice(located.cardIndex, 1);
      return placeCard(next, card, text(event, "beforeId")) ? next : null;
    }
    case "card.archived": {
      const located = locateCard(next, event.entityId);
      if (located) next.lanes[located.laneIndex]?.cards.splice(located.cardIndex, 1);
      return next;
    }
    case "card.restored": {
      if (locateCard(next, event.entityId)) return next;
      const card = buildCard(event);
      if (!card) return null;
      return placeCard(next, card, undefined) ? next : null;
    }
    case "list.created": {
      if (next.lanes.some((lane) => lane.list.id === event.entityId)) return next;
      const list = buildList(event);
      if (!list || list.parentId !== next.board?.id) return null;
      next.lanes.push({ list, cards: [] });
      return next;
    }
    case "list.moved": {
      const index = next.lanes.findIndex((lane) => lane.list.id === event.entityId);
      if (index < 0) return null;
      const [lane] = next.lanes.splice(index, 1);
      if (!lane) return null;
      lane.list = patchList(lane.list, event);
      const beforeId = text(event, "beforeId");
      const target = beforeId ? next.lanes.findIndex((item) => item.list.id === beforeId) : -1;
      if (target >= 0) next.lanes.splice(target, 0, lane);
      else next.lanes.push(lane);
      return next;
    }
    case "list.updated": {
      const lane = next.lanes.find((item) => item.list.id === event.entityId);
      if (!lane) return null;
      lane.list = patchList(lane.list, event);
      return next;
    }
    case "list.archived": {
      const index = next.lanes.findIndex((lane) => lane.list.id === event.entityId);
      if (index >= 0) next.lanes.splice(index, 1);
      return next;
    }
    default:
      return null;
  }
}
