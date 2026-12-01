import { z } from "zod";
import type { SearchKind, TraceKind } from "@agent-trace/contracts";
import { defineTool, workspaceField, revisionField, cursorField, limitField, referencesField } from "./shared.js";

const traceKind = z.enum(["decision", "discovery", "conclusion", "hypothesis"]);
const beforeField = z.number().int().positive().optional().describe("Return records older than this sequence.");

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("note"),
    workspaceId: workspaceField,
    kind: traceKind,
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(32_000),
    references: referencesField,
    sessionId: z.uuidv4().optional().describe("Override the session recorded for this note."),
  }),
  z.strictObject({
    action: z.literal("timeline_list"),
    workspaceId: workspaceField,
    status: z.enum(["active", "archived", "all"]).default("active"),
    kind: traceKind.optional(),
    search: z.string().trim().min(1).max(200).optional(),
    actorId: z.uuidv4().optional(),
    sessionId: z.uuidv4().optional(),
    before: beforeField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("timeline_get"),
    workspaceId: workspaceField,
    traceId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("timeline_edit"),
    workspaceId: workspaceField,
    traceId: z.uuidv4(),
    revision: revisionField,
    kind: traceKind,
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(32_000),
    references: referencesField,
  }),
  z.strictObject({
    action: z.literal("timeline_archive"),
    workspaceId: workspaceField,
    traceId: z.uuidv4(),
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("timeline_restore"),
    workspaceId: workspaceField,
    traceId: z.uuidv4(),
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("timeline_revisions"),
    workspaceId: workspaceField,
    traceId: z.uuidv4(),
    before: beforeField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("checkpoint_create"),
    workspaceId: workspaceField,
    objective: z.string().trim().min(1).max(200),
    currentStatus: z.string().trim().min(1).max(32_000),
    nextSteps: z.string().trim().max(32_000).optional(),
    blockers: z.string().trim().max(32_000).optional(),
    references: referencesField,
    sessionId: z.uuidv4().optional().describe("Override the session recorded for this checkpoint."),
  }),
  z.strictObject({
    action: z.literal("checkpoint_list"),
    workspaceId: workspaceField,
    actorId: z.uuidv4().optional(),
    sessionId: z.uuidv4().optional(),
    before: beforeField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("checkpoint_latest"),
    workspaceId: workspaceField,
    actorId: z.uuidv4().optional(),
    sessionId: z.uuidv4().optional(),
  }),
  z.strictObject({
    action: z.literal("checkpoint_get"),
    workspaceId: workspaceField,
    checkpointId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("artifact_create"),
    workspaceId: workspaceField,
    namespace: z
      .string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/)
      .describe("Stable namespace, such as a tool or plugin name."),
    type: z
      .string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/)
      .describe("Artifact type inside the namespace, such as report or bundle."),
    externalId: z.string().min(1).max(500),
    title: z.string().trim().min(1).max(200),
    metadataVersion: z.number().int().positive().optional(),
    metadata: z.record(z.string(), z.json()).optional(),
  }),
  z.strictObject({
    action: z.literal("artifact_list"),
    workspaceId: workspaceField,
    namespace: z.string().min(1).optional(),
    type: z.string().min(1).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("artifact_get"),
    workspaceId: workspaceField,
    artifactId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("artifact_references"),
    workspaceId: workspaceField,
    kind: z.enum(["card", "trace", "artifact"]),
    search: z.string().trim().min(1).max(200).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("search"),
    workspaceId: workspaceField,
    q: z.string().trim().min(1).max(200),
    boardId: z.uuidv4().optional(),
    kind: z.enum(["workspace", "board", "list", "card", "trace", "checkpoint", "artifact", "template"]).optional(),
    status: z.enum(["active", "archived", "all"]).default("active"),
    completion: z.enum(["open", "done"]).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("history_cursor"),
    workspaceId: workspaceField,
  }),
  z.strictObject({
    action: z.literal("history_list"),
    workspaceId: workspaceField,
    before: beforeField,
    limit: limitField,
    actorId: z.uuidv4().optional(),
    entityId: z.uuidv4().optional(),
    sessionId: z.uuidv4().optional(),
    type: z.string().trim().min(1).max(100).optional(),
  }),
  z.strictObject({
    action: z.literal("history_get"),
    workspaceId: workspaceField,
    eventId: z.uuidv4(),
  }),
]);

export const knowledgeTool = defineTool({
  name: "knowledge",
  description: [
    "Agent Trace knowledge and activity: timeline notes, checkpoints, artifacts, search and event history.",
    "note adds a timeline entry; timeline_* reads, edits and lists entries; checkpoint_* saves and reads session summaries.",
    "artifact_* registers external outputs and lists references; search spans the whole workspace;",
    "history_cursor/history_list/history_get read durable events (the same feed the SDK watch stream carries).",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const signal = context.signal;

    if (input.action === "note") {
      const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.timeline.create(
        {
          kind: input.kind as TraceKind,
          title: input.title,
          body: input.body,
          references: input.references ?? [],
        },
        { sessionId: input.sessionId ?? scope.sessionId, signal },
      );
    }

    if (input.action === "timeline_list") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.timeline.list(
        {
          status: input.status,
          ...(input.kind ? { kind: input.kind } : {}),
          ...(input.search ? { search: input.search } : {}),
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.before ? { before: input.before } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    if (input.action === "timeline_get") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.timeline.get(input.traceId, { signal });
    }

    if (input.action === "timeline_edit") {
      const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.timeline.edit(
        input.traceId,
        {
          kind: input.kind as TraceKind,
          title: input.title,
          body: input.body,
          references: input.references ?? [],
          revision: input.revision,
        },
        { signal },
      );
    }

    if (input.action === "timeline_archive") {
      const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.timeline.archive(input.traceId, input.revision, { signal });
    }

    if (input.action === "timeline_restore") {
      const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.timeline.restore(input.traceId, input.revision, { signal });
    }

    if (input.action === "timeline_revisions") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.timeline.revisions(input.traceId, input.before, { signal });
    }

    if (input.action === "checkpoint_create") {
      const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.checkpoints.create(
        {
          objective: input.objective,
          currentStatus: input.currentStatus,
          nextSteps: input.nextSteps ?? "",
          blockers: input.blockers ?? "",
          references: input.references ?? [],
        },
        { sessionId: input.sessionId ?? scope.sessionId, signal },
      );
    }

    if (input.action === "checkpoint_list") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.checkpoints.list(
        {
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          ...(input.before ? { before: input.before } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    if (input.action === "checkpoint_latest") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.checkpoints.latest(
        {
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        },
        { signal },
      );
    }

    if (input.action === "checkpoint_get") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.checkpoints.get(input.checkpointId, { signal });
    }

    if (input.action === "artifact_create") {
      const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.artifacts.create(
        {
          namespace: input.namespace,
          type: input.type,
          externalId: input.externalId,
          title: input.title,
          metadataVersion: input.metadataVersion ?? 1,
          metadata: input.metadata ?? {},
        },
        { signal },
      );
    }

    if (input.action === "artifact_list") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.artifacts.list(
        {
          ...(input.namespace ? { namespace: input.namespace } : {}),
          ...(input.type ? { type: input.type } : {}),
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    if (input.action === "artifact_get") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.artifacts.get(input.artifactId, { signal });
    }

    if (input.action === "artifact_references") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.artifacts.references(
        {
          kind: input.kind,
          ...(input.search ? { search: input.search } : {}),
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    if (input.action === "search") {
      const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
      return scope.workspace.search.run(
        {
          q: input.q,
          status: input.status,
          ...(input.boardId ? { boardId: input.boardId } : {}),
          ...(input.kind ? { kind: input.kind as SearchKind } : {}),
          ...(input.completion ? { completion: input.completion } : {}),
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal },
      );
    }

    const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
    if (input.action === "history_cursor") return scope.workspace.history.cursor({ signal });
    if (input.action === "history_get") return scope.workspace.history.get(input.eventId, { signal });
    return scope.workspace.history.list(
      {
        ...(input.before ? { before: input.before } : {}),
        ...(input.limit ? { limit: input.limit } : {}),
        ...(input.actorId ? { actorId: input.actorId } : {}),
        ...(input.entityId ? { entityId: input.entityId } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(input.type ? { type: input.type } : {}),
      },
      { signal },
    );
  },
});
