import { z } from "zod";
import {
  createTaskSchema,
  taskCommandSchema,
  taskPageQuerySchema,
  taskPublicationSchema,
} from "@agent-trace/contracts";
import { cardIdField, defineTool, idempotencyField, limitField, revisionField, workspaceField } from "./shared.js";
import { requireValue } from "./shared.js";

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    workspaceId: workspaceField,
    global: z.boolean().optional(),
    cursor: taskPageQuerySchema.shape.cursor,
    limit: limitField,
    state: taskPageQuerySchema.shape.state,
    capability: taskPageQuerySchema.shape.capability,
    available: z.boolean().optional(),
  }),
  z.strictObject({ action: z.literal("get"), workspaceId: workspaceField, cardId: cardIdField }),
  z.strictObject({
    action: z.literal("create"),
    workspaceId: workspaceField,
    task: createTaskSchema,
    key: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("publish"),
    workspaceId: workspaceField,
    cardId: cardIdField,
    publication: taskPublicationSchema,
  }),
  z.strictObject({
    action: z.literal("claim"),
    workspaceId: workspaceField,
    cardId: cardIdField,
    revision: revisionField,
    key: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("command"),
    workspaceId: workspaceField,
    cardId: cardIdField,
    command: taskCommandSchema,
  }),
]);

export const taskTool = defineTool({
  name: "task",
  description:
    "Operate on the shared Task Pool over existing Kanban cards. List the pool, read a task, create a task or subtask, publish a card or claim it atomically. Command actions include assign, start, progress, block, wait, resume, delegate, accept or decline delegation, cooperate, complete, request review, review and release. Use the current task revision and lease generation returned by the server.",
  input,
  async run(input, context) {
    const { runtime, sessionKey, signal } = context;
    if (input.action === "list" && input.global) {
      return (await runtime.sdk()).tasks.list(
        undefined,
        {
          cursor: input.cursor,
          limit: input.limit ?? 15,
          state: input.state,
          capability: input.capability,
          available: input.available ? true : undefined,
        },
        { signal },
      );
    }
    const scope = await runtime.read(sessionKey, input.workspaceId);
    const { sdk, workspaceId } = scope;
    switch (input.action) {
      case "list":
        return sdk.tasks.list(
          workspaceId,
          {
            cursor: input.cursor,
            limit: input.limit ?? 15,
            state: input.state,
            capability: input.capability,
            available: input.available ? true : undefined,
          },
          { signal },
        );
      case "get":
        return sdk.tasks.get(workspaceId, input.cardId, { signal });
      case "create":
        return sdk.tasks.create(workspaceId, input.task, { key: input.key, sessionId: scope.sessionId });
      case "publish":
        return sdk.tasks.publish(workspaceId, input.cardId, input.publication);
      case "claim": {
        const active = requireValue(
          await runtime.writeSession(sessionKey, workspaceId),
          "Attach an Agent Trace session before claiming.",
        );
        const task = await sdk.tasks.claim(
          workspaceId,
          input.cardId,
          { sessionId: active, revision: input.revision },
          { key: input.key },
        );
        if (task.lease) await runtime.trackTaskLease(sessionKey, workspaceId, task.cardId, task.lease);
        return task;
      }
      case "command": {
        const task = await sdk.tasks.command(workspaceId, input.cardId, input.command);
        if (task.lease) await runtime.trackTaskLease(sessionKey, workspaceId, task.cardId, task.lease);
        else if ("leaseId" in input.command)
          runtime.forgetTaskLease(sessionKey, workspaceId, input.cardId, input.command.leaseId);
        return task;
      }
    }
  },
});
