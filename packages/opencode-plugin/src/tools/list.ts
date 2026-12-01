import { z } from "zod";
import {
  defineTool,
  workspaceField,
  boardIdField,
  listIdField,
  revisionField,
  idempotencyField,
  cursorField,
  limitField,
  statusField,
} from "./shared.js";

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: listIdField,
  }),
  z.strictObject({
    action: z.literal("create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    title: z.string().trim().min(1).max(200),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: listIdField,
    revision: revisionField,
    title: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: listIdField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("restore"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: listIdField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("move"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: listIdField,
    revision: revisionField,
    beforeId: z.uuidv4().nullable().default(null).describe("List that follows this one, or null to move to the end."),
  }),
  z.strictObject({
    action: z.literal("duplicate"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: listIdField,
    revision: revisionField,
    title: z.string().trim().min(1).max(200),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("cards"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: listIdField,
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
]);

export const listTool = defineTool({
  name: "list",
  description: [
    "Read and manage Kanban lists (columns) and the cards inside them.",
    "list/get/create/edit/archive/restore/move/duplicate cover lists; cards pages through a list's cards.",
    "Use the card tool to create, move or edit individual cards.",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const signal = context.signal;

    if (input.action === "cards") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace
        .board(input.boardId)
        .list(input.listId)
        .cards.list(
          {
            ...(input.status ? { status: input.status } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.limit ? { limit: input.limit } : {}),
          },
          { signal },
        );
    }

    if (input.action === "list") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.boards.board(input.boardId).lists.list(
        {
          ...(input.status ? { status: input.status } : {}),
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    if (input.action === "get") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.board(input.boardId).list(input.listId).get({ signal });
    }

    const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
    const lists = scope.workspace.board(input.boardId).lists;
    if (input.action === "create") {
      return lists.create(input.title, { key: input.idempotencyKey, signal });
    }

    const list = scope.workspace.board(input.boardId).list(input.listId);
    switch (input.action) {
      case "edit":
        return list.edit(input.revision, input.title, { signal });
      case "archive":
        return list.archive(input.revision, { signal });
      case "restore":
        return list.restore(input.revision, { signal });
      case "move":
        return list.move(input.revision, input.beforeId, { signal });
      case "duplicate":
        return list.duplicate(input.title, input.revision, { key: input.idempotencyKey, signal });
    }
  },
});
