import { z } from "zod";
import { automationDefinitionSchema } from "@agent-trace/contracts";
import {
  defineTool,
  workspaceField,
  boardIdField,
  revisionField,
  idempotencyField,
  cursorField,
  limitField,
} from "./shared.js";

const automationTitle = z.string().trim().min(1).max(200);

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    status: z.enum(["active", "archived"]).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    automationId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    title: automationTitle,
    definition: automationDefinitionSchema,
    enabled: z.boolean().default(true),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    automationId: z.uuidv4(),
    revision: revisionField,
    title: automationTitle.optional(),
    definition: automationDefinitionSchema.optional(),
    enabled: z.boolean().optional(),
  }),
  z.strictObject({
    action: z.literal("archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    automationId: z.uuidv4(),
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("restore"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    automationId: z.uuidv4(),
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("runs"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    ruleId: z.uuidv4().optional(),
    before: z.number().int().positive().optional(),
    limit: limitField,
  }),
]);

export const automationTool = defineTool({
  name: "automation",
  description: [
    "Read and manage Agent Trace board automations and inspect their runs.",
    "list/get/create/edit/archive/restore cover rules with a trigger, conditions and actions;",
    "runs lists applied, skipped and failed executions. Edit only the fields that change; the rest are preserved.",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const signal = context.signal;

    if (input.action === "list" || input.action === "get" || input.action === "runs") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      const address = { workspaceId: scope.workspaceId, boardId: input.boardId };
      if (input.action === "get") return scope.sdk.automations.get(address, input.automationId, { signal });
      if (input.action === "list") {
        return scope.workspace.boards.board(input.boardId).automations.list(
          {
            ...(input.status ? { status: input.status } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.limit ? { limit: input.limit } : {}),
          },
          { signal },
        );
      }
      return scope.workspace.boards.board(input.boardId).automations.runs(
        {
          ...(input.ruleId ? { ruleId: input.ruleId } : {}),
          ...(input.before ? { before: input.before } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
    const address = { workspaceId: scope.workspaceId, boardId: input.boardId };

    switch (input.action) {
      case "create":
        return scope.sdk.automations.create(
          address,
          { title: input.title, definition: input.definition, enabled: input.enabled },
          { key: input.idempotencyKey, signal },
        );
      case "edit": {
        const current = await scope.sdk.automations.get(address, input.automationId, { signal });
        return scope.sdk.automations.edit(
          address,
          input.automationId,
          {
            revision: input.revision,
            title: input.title ?? current.title,
            definition: input.definition ?? current.definition,
            enabled: input.enabled ?? current.enabled,
          },
          { signal },
        );
      }
      case "archive":
        return scope.sdk.automations.archive(address, input.automationId, input.revision, { signal });
      case "restore":
        return scope.sdk.automations.restore(address, input.automationId, input.revision, { signal });
    }
  },
});
