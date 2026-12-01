import { z } from "zod";
import { defineTool, workspaceField, revisionField, idempotencyField, cursorField, limitField } from "./shared.js";

const templateSource = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("board"),
    boardId: z.uuidv4(),
  }),
  z.strictObject({
    kind: z.literal("card"),
    boardId: z.uuidv4(),
    cardId: z.uuidv4(),
  }),
]);

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    workspaceId: workspaceField,
    kind: z.enum(["card", "board"]).optional(),
    status: z.enum(["active", "archived"]).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("get"),
    workspaceId: workspaceField,
    templateId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("save"),
    workspaceId: workspaceField,
    title: z.string().trim().min(1).max(200),
    revision: revisionField.describe("Revision of the source board or card being captured."),
    source: templateSource,
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("apply"),
    workspaceId: workspaceField,
    templateId: z.uuidv4(),
    title: z.string().trim().min(1).max(200),
    revision: revisionField.describe("Current template revision."),
    destination: z
      .strictObject({
        boardId: z.uuidv4(),
        listId: z.uuidv4(),
      })
      .optional()
      .describe("Board and list that receive a card template. Board templates use the workspace."),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("archive"),
    workspaceId: workspaceField,
    templateId: z.uuidv4(),
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("restore"),
    workspaceId: workspaceField,
    templateId: z.uuidv4(),
    revision: revisionField,
  }),
]);

export const templateTool = defineTool({
  name: "template",
  description: [
    "Save, apply and manage Agent Trace board and card templates.",
    "save captures a board or card at its current revision; apply creates a copy, using destination for card templates;",
    "list/get/archive/restore manage saved templates.",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const signal = context.signal;

    if (input.action === "list" || input.action === "get") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      if (input.action === "get") return scope.workspace.templates.get(input.templateId, { signal });
      return scope.workspace.templates.list(
        {
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);

    switch (input.action) {
      case "save":
        return scope.workspace.templates.save(
          { title: input.title, revision: input.revision, source: input.source },
          { key: input.idempotencyKey, signal },
        );
      case "apply":
        return scope.workspace.templates.apply(
          input.templateId,
          {
            title: input.title,
            revision: input.revision,
            ...(input.destination ? { destination: input.destination } : {}),
          },
          { key: input.idempotencyKey, signal },
        );
      case "archive":
        return scope.workspace.templates.archive(input.templateId, input.revision, { signal });
      case "restore":
        return scope.workspace.templates.restore(input.templateId, input.revision, { signal });
    }
  },
});
