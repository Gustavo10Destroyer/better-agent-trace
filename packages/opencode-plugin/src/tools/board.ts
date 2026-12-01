import { z } from "zod";
import {
  defineTool,
  workspaceField,
  boardIdField,
  revisionField,
  idempotencyField,
  cursorField,
  limitField,
  statusField,
} from "./shared.js";

const catalogTitle = z.string().trim().min(1).max(200);
const catalogDefinition = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("label"),
    title: catalogTitle,
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
  }),
  z.strictObject({
    kind: z.literal("field"),
    title: catalogTitle,
    fieldType: z.enum(["text", "number", "checkbox", "date", "select"]),
    options: z.array(catalogTitle).max(100),
  }),
]);

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    workspaceId: workspaceField,
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
  }),
  z.strictObject({
    action: z.literal("create"),
    workspaceId: workspaceField,
    title: z.string().trim().min(1).max(200),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    revision: revisionField,
    title: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("restore"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("duplicate"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    revision: revisionField,
    title: z.string().trim().min(1).max(200),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("snapshot"),
    workspaceId: workspaceField,
    boardId: z.uuidv4().optional().describe("Limit the snapshot to one board. Omit it for every board."),
  }),
  z.strictObject({
    action: z.literal("catalog_list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
  }),
  z.strictObject({
    action: z.literal("catalog_get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    definitionId: z.uuidv4(),
    definitionKind: z.enum(["label", "field"]).default("label"),
  }),
  z.strictObject({
    action: z.literal("catalog_create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    definition: catalogDefinition,
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("catalog_edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    definitionId: z.uuidv4(),
    revision: revisionField,
    definition: catalogDefinition,
  }),
  z.strictObject({
    action: z.literal("catalog_archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    definitionId: z.uuidv4(),
    revision: revisionField,
    archived: z.boolean().default(true),
  }),
]);

export const boardTool = defineTool({
  name: "board",
  description: [
    "Read and manage Agent Trace boards and their label/field catalog.",
    "list/get/create/edit/archive/restore/duplicate/snapshot address boards; snapshot returns every list and card,",
    "catalog_list/catalog_get/catalog_create/catalog_edit/catalog_archive manage labels and fields.",
    "Use the list and card tools for columns and cards.",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const signal = context.signal;

    if (input.action === "list") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.boards.list(
        {
          ...(input.status ? { status: input.status } : {}),
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    if (input.action === "catalog_list") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.sdk.catalog.list({ workspaceId: scope.workspaceId, boardId: input.boardId }, { signal });
    }

    if (input.action === "catalog_get") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      const address = { workspaceId: scope.workspaceId, boardId: input.boardId };
      return input.definitionKind === "field"
        ? scope.sdk.catalog.field(address, input.definitionId, { signal })
        : scope.sdk.catalog.label(address, input.definitionId, { signal });
    }

    if (input.action === "snapshot") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.sdk.kanban.snapshot(scope.workspaceId, input.boardId, { signal });
    }

    if (input.action === "get") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.board(input.boardId).get({ signal });
    }

    const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);

    if (input.action === "catalog_create") {
      return scope.sdk.catalog.create({ workspaceId: scope.workspaceId, boardId: input.boardId }, input.definition, {
        key: input.idempotencyKey,
        signal,
      });
    }

    if (input.action === "catalog_edit") {
      return scope.sdk.catalog.edit(
        { workspaceId: scope.workspaceId, boardId: input.boardId },
        input.definitionId,
        input.revision,
        input.definition,
        { signal },
      );
    }

    if (input.action === "catalog_archive") {
      return scope.sdk.catalog.archive(
        { workspaceId: scope.workspaceId, boardId: input.boardId },
        input.definitionId,
        input.revision,
        input.archived,
        { signal },
      );
    }

    if (input.action === "create") {
      return scope.workspace.boards.create(input.title, { key: input.idempotencyKey, signal });
    }

    const board = scope.workspace.board(input.boardId);
    switch (input.action) {
      case "edit":
        return board.edit(input.revision, input.title, { signal });
      case "archive":
        return board.archive(input.revision, { signal });
      case "restore":
        return board.restore(input.revision, { signal });
      case "duplicate":
        return board.duplicate(input.title, input.revision, { key: input.idempotencyKey, signal });
    }
  },
});
