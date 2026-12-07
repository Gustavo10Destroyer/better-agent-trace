import { z } from "zod";
import { defineTool, workspaceField, revisionField, idempotencyField, cursorField, limitField } from "./shared.js";

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    status: z.enum(["active", "archived"]).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("get"),
    workspaceId: workspaceField,
  }),
  z.strictObject({
    action: z.literal("create"),
    name: z.string().trim().min(1).max(120),
    description: z.string().max(32_000).optional(),
    idempotencyKey: idempotencyField,
  }),
  z
    .strictObject({
      action: z.literal("edit"),
      workspaceId: workspaceField,
      revision: revisionField,
      name: z.string().trim().min(1).max(120).optional(),
      description: z.string().max(32_000).optional(),
    })
    .refine((value) => value.name !== undefined || value.description !== undefined, {
      message: "Pass name, description or both.",
    }),
  z.strictObject({
    action: z.literal("archive"),
    workspaceId: workspaceField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("restore"),
    workspaceId: workspaceField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("resolve"),
    path: z.string().min(1).optional().describe("Directory to resolve. Defaults to the project directory."),
  }),
  z.strictObject({
    action: z.literal("bindings"),
    workspaceId: workspaceField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("binding_get"),
    workspaceId: workspaceField,
    bindingId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("bind"),
    workspaceId: workspaceField,
    path: z.string().min(1).describe("Directory to associate with the workspace."),
  }),
  z.strictObject({
    action: z.literal("binding_archive"),
    workspaceId: workspaceField,
    bindingId: z.uuidv4(),
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("binding_restore"),
    workspaceId: workspaceField,
    bindingId: z.uuidv4(),
    revision: revisionField,
  }),
]);

export const workspaceTool = defineTool({
  name: "workspace",
  description: [
    "Read and manage Agent Trace workspaces and directory bindings.",
    "list/get/create/edit/archive/restore cover workspaces; resolve maps a directory to its binding;",
    "bindings/binding_get/bind/binding_archive/binding_restore manage directory bindings.",
    "Writes that accept a revision require the revision returned by the last read.",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const sdk = await runtime.sdk();
    const { sessionKey, signal } = context;

    switch (input.action) {
      case "list":
        return sdk.workspaces.list(
          {
            ...(input.status ? { status: input.status } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.limit ? { limit: input.limit } : {}),
          },
          { signal },
        );
      case "get":
        return sdk.workspaces.get(await runtime.workspace(input.workspaceId, sessionKey), { signal });
      case "create":
        return sdk.workspaces.create(
          { name: input.name, description: input.description ?? "" },
          { key: input.idempotencyKey, signal },
        );
      case "edit": {
        const workspaceId = await runtime.workspace(input.workspaceId, sessionKey);
        const current = await sdk.workspaces.get(workspaceId, { signal });
        return sdk.workspaces.edit(
          workspaceId,
          {
            name: input.name ?? current.name,
            description: input.description ?? current.description,
            revision: input.revision,
          },
          { signal },
        );
      }
      case "archive":
        return sdk.workspaces.archive(await runtime.workspace(input.workspaceId, sessionKey), input.revision, {
          signal,
        });
      case "restore":
        return sdk.workspaces.restore(await runtime.workspace(input.workspaceId, sessionKey), input.revision, {
          signal,
        });
      case "resolve":
        return runtime.resolveDirectory(input.path, signal);
      case "bindings":
        return sdk.bindings.list(
          await runtime.workspace(input.workspaceId, sessionKey),
          {
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.limit ? { limit: input.limit } : {}),
          },
          { signal },
        );
      case "binding_get":
        return sdk.bindings.get(await runtime.workspace(input.workspaceId, sessionKey), input.bindingId, { signal });
      case "bind":
        return sdk.bindings.create(
          await runtime.workspace(input.workspaceId, sessionKey),
          await runtime.canonicalDirectory(input.path),
          { signal, hostId: runtime.options.executionHostId },
        );
      case "binding_archive":
        return sdk.bindings.archive(
          await runtime.workspace(input.workspaceId, sessionKey),
          input.bindingId,
          input.revision,
          {
            signal,
          },
        );
      case "binding_restore":
        return sdk.bindings.restore(
          await runtime.workspace(input.workspaceId, sessionKey),
          input.bindingId,
          input.revision,
          {
            signal,
          },
        );
    }
  },
});
