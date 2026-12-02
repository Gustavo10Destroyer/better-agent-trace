import { describe, expect, it } from "vitest";
import type { EventEnvelope, KanbanBoard, KanbanCard, KanbanList, KanbanSnapshot } from "@agent-trace/contracts";
import { projectKanbanEvent } from "../src/features/kanban/project-event.js";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const boardId = "22222222-2222-4222-8222-222222222222";
const todoId = "33333333-3333-4333-8333-333333333333";
const doneId = "44444444-4444-4444-8444-444444444444";
const cardAId = "55555555-5555-4555-8555-555555555555";
const cardBId = "66666666-6666-4666-8666-666666666666";
const cardCId = "77777777-7777-4777-8777-777777777777";
const at = "2026-01-01T00:00:00.000Z";

const board: KanbanBoard = {
  id: boardId,
  workspaceId,
  kind: "board",
  parentId: null,
  title: "Quadro",
  revision: 1,
  completed: false,
  archivedAt: null,
  createdAt: at,
  updatedAt: at,
};

const todo: KanbanList = {
  id: todoId,
  workspaceId,
  kind: "list",
  parentId: boardId,
  title: "A fazer",
  revision: 1,
  completed: false,
  archivedAt: null,
  createdAt: at,
  updatedAt: at,
};

const done: KanbanList = { ...todo, id: doneId, title: "Concluído" };

const cardA: KanbanCard = {
  id: cardAId,
  workspaceId,
  kind: "card",
  parentId: todoId,
  title: "A",
  revision: 1,
  completed: false,
  archivedAt: null,
  createdAt: at,
  updatedAt: at,
};

function snapshot(): KanbanSnapshot {
  return {
    sequence: 10,
    boards: [board],
    board,
    lanes: [
      { list: todo, cards: [cardA] },
      { list: done, cards: [] },
    ],
  };
}

let eventId = 0;
function event(
  sequence: number,
  type: string,
  entityId: string,
  payload: EventEnvelope["payload"] = {},
): EventEnvelope {
  eventId += 1;
  return {
    eventId: `00000000-0000-4000-8000-${String(eventId).padStart(12, "0")}`,
    workspaceId,
    sequence,
    type,
    version: 1,
    actorId: "88888888-8888-4888-8888-888888888888",
    actor: {
      id: "88888888-8888-4888-8888-888888888888",
      type: "agent",
      name: "Mira",
      avatar: null,
    },
    sessionId: null,
    entityId,
    occurredAt: at,
    payload,
  };
}

describe("projectKanbanEvent", () => {
  it("projects creation, movement and completion without touching the previous snapshot", () => {
    const current = snapshot();
    const created = projectKanbanEvent(
      current,
      event(11, "card.created", cardBId, {
        boardId,
        parentId: todoId,
        title: "B",
        revision: 1,
      }),
    )!;
    expect(created.sequence).toBe(11);
    expect(created.lanes[0]?.cards.map((card) => card.title)).toEqual(["A", "B"]);
    expect(current.lanes[0]?.cards.map((card) => card.title)).toEqual(["A"]);

    const moved = projectKanbanEvent(
      created,
      event(12, "card.moved", cardBId, {
        boardId,
        fromParentId: todoId,
        parentId: doneId,
        title: "B",
        completed: false,
        revision: 2,
        beforeId: null,
      }),
    )!;
    expect(moved.lanes[0]?.cards.map((card) => card.id)).toEqual([cardAId]);
    expect(moved.lanes[1]?.cards.map((card) => card.id)).toEqual([cardBId]);
    expect(moved.lanes[1]?.cards[0]?.parentId).toBe(doneId);

    const completed = projectKanbanEvent(
      moved,
      event(13, "card.completion_changed", cardBId, {
        boardId,
        fromParentId: doneId,
        parentId: doneId,
        title: "B",
        completed: true,
        revision: 3,
      }),
    )!;
    expect(completed.lanes[1]?.cards[0]?.completed).toBe(true);
    expect(completed.sequence).toBe(13);
  });

  it("inserts a moved card before the requested sibling", () => {
    const created = projectKanbanEvent(
      snapshot(),
      event(11, "card.created", cardBId, { boardId, parentId: todoId, title: "B", revision: 1 }),
    )!;
    const createdC = projectKanbanEvent(
      created,
      event(12, "card.created", cardCId, { boardId, parentId: todoId, title: "C", revision: 1 }),
    )!;
    const moved = projectKanbanEvent(
      createdC,
      event(13, "card.moved", cardCId, {
        boardId,
        fromParentId: todoId,
        parentId: todoId,
        title: "C",
        completed: false,
        revision: 2,
        beforeId: cardAId,
      }),
    )!;
    expect(moved.lanes[0]?.cards.map((card) => card.title)).toEqual(["C", "A", "B"]);
  });

  it("archives and restores a card with the payload fields", () => {
    const archived = projectKanbanEvent(
      snapshot(),
      event(11, "card.archived", cardAId, {
        boardId,
        fromParentId: todoId,
        parentId: todoId,
        title: "A",
        completed: false,
        revision: 2,
      }),
    )!;
    expect(archived.lanes[0]?.cards).toEqual([]);

    const restored = projectKanbanEvent(
      archived,
      event(12, "card.restored", cardAId, {
        boardId,
        fromParentId: todoId,
        parentId: todoId,
        title: "A restaurado",
        completed: true,
        revision: 3,
      }),
    )!;
    expect(restored.lanes[0]?.cards[0]).toMatchObject({
      id: cardAId,
      title: "A restaurado",
      completed: true,
      revision: 3,
      parentId: todoId,
    });
  });

  it("projects card title updates and duplicates", () => {
    const updated = projectKanbanEvent(
      snapshot(),
      event(11, "card.updated", cardAId, {
        boardId,
        fromParentId: todoId,
        parentId: todoId,
        title: "A renomeado",
        completed: false,
        revision: 2,
      }),
    )!;
    expect(updated.lanes[0]?.cards[0]?.title).toBe("A renomeado");

    const duplicated = projectKanbanEvent(
      updated,
      event(12, "card.duplicated", cardBId, {
        boardId,
        parentId: todoId,
        sourceCardId: cardAId,
        title: "Cópia",
        revision: 1,
      }),
    )!;
    expect(duplicated.lanes[0]?.cards.map((card) => card.title)).toEqual(["A renomeado", "Cópia"]);
  });

  it("projects list creation, ordering, rename and archive", () => {
    const created = projectKanbanEvent(
      snapshot(),
      event(11, "list.created", "99999999-9999-4999-8999-999999999999", {
        boardId,
        parentId: boardId,
        title: "Revisão",
        revision: 1,
      }),
    )!;
    expect(created.lanes.map((lane) => lane.list.title)).toEqual(["A fazer", "Concluído", "Revisão"]);

    const moved = projectKanbanEvent(
      created,
      event(12, "list.moved", "99999999-9999-4999-8999-999999999999", {
        boardId,
        fromParentId: boardId,
        parentId: boardId,
        title: "Revisão",
        revision: 2,
        beforeId: todoId,
      }),
    )!;
    expect(moved.lanes.map((lane) => lane.list.title)).toEqual(["Revisão", "A fazer", "Concluído"]);

    const renamed = projectKanbanEvent(
      moved,
      event(13, "list.updated", "99999999-9999-4999-8999-999999999999", {
        boardId,
        fromParentId: boardId,
        parentId: boardId,
        title: "Revisado",
        revision: 3,
      }),
    )!;
    expect(renamed.lanes[0]?.list.title).toBe("Revisado");

    const archived = projectKanbanEvent(
      renamed,
      event(14, "list.archived", "99999999-9999-4999-8999-999999999999", {
        boardId,
        fromParentId: boardId,
        parentId: boardId,
        title: "Revisado",
        revision: 4,
      }),
    )!;
    expect(archived.lanes.map((lane) => lane.list.title)).toEqual(["A fazer", "Concluído"]);
  });

  it("returns the same snapshot when the event is already applied", () => {
    const current = snapshot();
    expect(projectKanbanEvent(current, event(10, "card.updated", cardAId))).toBe(current);
    expect(projectKanbanEvent(current, event(9, "card.updated", cardAId))).toBe(current);
  });

  it("returns null when the event cannot be represented locally", () => {
    expect(projectKanbanEvent(snapshot(), event(11, "card.moved", cardBId, { boardId, parentId: doneId }))).toBeNull();
    expect(
      projectKanbanEvent(snapshot(), event(11, "list.restored", doneId, { boardId, parentId: boardId })),
    ).toBeNull();
    expect(projectKanbanEvent(snapshot(), event(11, "trace.created", cardAId))).toBeNull();
  });
});
