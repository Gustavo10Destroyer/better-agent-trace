import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";
import { z } from "zod";
import type { JSONType } from "zod";
import { bulkCardsSchema, cardCommandSchema, coverSchema, fieldValueSchema } from "@agent-trace/contracts";
import type { CardAddress, DescriptionInput } from "@agent-trace/contracts";
import {
  defineTool,
  workspaceField,
  boardIdField,
  cardIdField,
  cardListIdField,
  revisionField,
  idempotencyField,
  cursorField,
  limitField,
  statusField,
  locationFor,
  localPath,
} from "./shared.js";
import type { ToolCallContext } from "./shared.js";

const descriptionFields = {
  markdown: z.string().max(160_000).optional().describe("Markdown source; converted to the canonical document."),
  document: z.record(z.string(), z.json()).optional().describe("A Tiptap document instead of Markdown."),
};

type DescriptionFields = {
  markdown?: string | undefined;
  document?: Record<string, JSONType> | undefined;
};

function description(input: DescriptionFields): DescriptionInput {
  if (input.markdown !== undefined) return { format: "markdown", markdown: input.markdown };
  if (input.document !== undefined) return { format: "tiptap", version: 1, document: input.document };
  throw new Error("Pass markdown or document.");
}

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: z.uuidv4().describe("List that receives the card."),
    title: z.string().trim().min(1).max(200),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
  }),
  z.strictObject({
    action: z.literal("details"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
  }),
  z.strictObject({
    action: z.literal("projection"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    include: z
      .array(
        z.enum([
          "description",
          "checklists",
          "comments",
          "labels",
          "fields",
          "dependencies",
          "attachments",
          "artifacts",
        ]),
      )
      .max(8)
      .optional(),
    view: z.enum(["compact", "full"]).default("compact"),
  }),
  z.strictObject({
    action: z.literal("activity"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    before: z.number().int().positive().optional(),
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    title: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("restore"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
  }),
  z.strictObject({
    action: z.literal("move"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    beforeId: z.uuidv4().nullable().default(null).describe("Card that follows this one, or null to move to the end."),
    destinationListId: z.uuidv4().optional().describe("Target list. Omit it to stay in the current list."),
  }),
  z.strictObject({
    action: z.literal("complete"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    completed: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal("duplicate"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    revision: revisionField,
    title: z.string().trim().min(1).max(200),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("bulk"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    bulkAction: bulkCardsSchema.shape.action,
    cards: bulkCardsSchema.shape.cards,
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("command"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    revision: revisionField,
    command: cardCommandSchema.shape.command,
  }),
  z.strictObject({
    action: z.literal("description_set"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    ...descriptionFields,
  }),
  z.strictObject({
    action: z.literal("description_block_replace"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    index: z.number().int().nonnegative().describe("Zero-based top-level block position."),
    ...descriptionFields,
  }),
  z.strictObject({
    action: z.literal("dates_set"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    startDate: z.iso.date().nullable().optional().describe("Null clears the start date."),
    dueDate: z.iso.date().nullable().optional().describe("Null clears the due date."),
  }),
  z.strictObject({
    action: z.literal("cover_set"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    cover: coverSchema.nullable(),
  }),
  z.strictObject({
    action: z.literal("label_set"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    labelId: z.uuidv4(),
    selected: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("field_set"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    fieldId: z.uuidv4(),
    value: fieldValueSchema.nullable().describe("Null clears the field."),
  }),
  z.strictObject({
    action: z.literal("checklist_create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    title: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("checklist_edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    checklistId: z.uuidv4(),
    title: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("checklist_archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    checklistId: z.uuidv4(),
    archived: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal("checklist_item_create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    checklistId: z.uuidv4(),
    title: z.string().trim().min(1).max(200),
  }),
  z.strictObject({
    action: z.literal("checklist_item_edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    checklistId: z.uuidv4(),
    itemId: z.uuidv4(),
    title: z.string().trim().min(1).max(200),
    completed: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("checklist_item_archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    checklistId: z.uuidv4(),
    itemId: z.uuidv4(),
    archived: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal("checklist_item_move"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    checklistId: z.uuidv4(),
    itemId: z.uuidv4(),
    beforeId: z.uuidv4().nullable().describe("Item that follows this one, or null to move to the end."),
  }),
  z.strictObject({
    action: z.literal("comment_create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    body: z.string().trim().min(1).max(20_000),
    mentionIds: z.array(z.uuidv4()).max(50).default([]),
  }),
  z.strictObject({
    action: z.literal("comment_edit"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    commentId: z.uuidv4(),
    body: z.string().trim().min(1).max(20_000),
    mentionIds: z.array(z.uuidv4()).max(50).default([]),
  }),
  z.strictObject({
    action: z.literal("comment_archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    commentId: z.uuidv4(),
    archived: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal("dependency_create"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    targetId: z.uuidv4(),
    relationship: z.enum(["blocks", "relates"]),
  }),
  z.strictObject({
    action: z.literal("dependency_archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    dependencyId: z.uuidv4(),
    archived: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal("artifact_set"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    artifactId: z.uuidv4(),
    selected: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("checklist_list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("checklist_get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    checklistId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("checklist_item_list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    checklistId: z.uuidv4(),
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("checklist_item_get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    checklistId: z.uuidv4(),
    itemId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("comment_list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("comment_get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    commentId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("dependency_list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("dependency_get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    dependencyId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("attachment_list"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    status: statusField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("attachment_get"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    attachmentId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("attachment_upload"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    revision: revisionField,
    path: z.string().min(1).describe("Local file to upload, absolute or relative to the project directory."),
    name: z.string().min(1).max(255).optional(),
    idempotencyKey: idempotencyField,
  }),
  z.strictObject({
    action: z.literal("attachment_download"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    attachmentId: z.uuidv4(),
    path: z.string().min(1).describe("Local destination, absolute or relative to the project directory."),
    range: z.string().min(1).optional().describe("Optional HTTP Range header, such as bytes=0-1023."),
  }),
  z.strictObject({
    action: z.literal("attachment_archive"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    listId: cardListIdField,
    cardId: cardIdField,
    revision: revisionField,
    attachmentId: z.uuidv4(),
    archived: z.boolean().default(true),
  }),
  z.strictObject({
    action: z.literal("attachment_url"),
    workspaceId: workspaceField,
    boardId: boardIdField,
    cardId: cardIdField,
    attachmentId: z.uuidv4(),
    inline: z.boolean().default(false),
  }),
]);

type CardToolInput = z.output<typeof input>;
const readActions = [
  "get",
  "details",
  "projection",
  "activity",
  "checklist_list",
  "checklist_get",
  "checklist_item_list",
  "checklist_item_get",
  "comment_list",
  "comment_get",
  "dependency_list",
  "dependency_get",
  "attachment_list",
  "attachment_get",
  "attachment_download",
  "attachment_url",
] as const;
type ReadAction = (typeof readActions)[number];
type ReadInput = Extract<CardToolInput, { action: ReadAction }>;
type WriteInput = Exclude<CardToolInput, ReadInput>;

function isReadAction(action: CardToolInput["action"]): action is ReadAction {
  return (readActions as readonly string[]).includes(action);
}

function resourceQuery(input: ReadInput) {
  return {
    ...("status" in input && input.status ? { status: input.status } : {}),
    ...("cursor" in input && input.cursor ? { cursor: input.cursor } : {}),
    ...("limit" in input && input.limit ? { limit: input.limit } : {}),
  };
}

export const cardTool = defineTool({
  name: "card",
  description: [
    "Read and manage Agent Trace cards and everything on them.",
    "Lifecycle: create/get/details/projection/activity/edit/archive/restore/move/complete/duplicate/bulk/command.",
    "Content: description_set, description_block_replace, dates_set, cover_set, label_set, field_set.",
    "Checklists: checklist_create/edit/archive, checklist_item_create/edit/archive/move and matching reads.",
    "Threads: comment_*, dependency_*, artifact_set; attachments: attachment_list/get/upload/download/archive/url.",
    "Read the card first and retry conflicts with the latest revision. `command` accepts any raw CardCommand.",
  ].join(" "),
  input,
  async run(input, context) {
    return isReadAction(input.action) ? readCard(input as ReadInput, context) : writeCard(input as WriteInput, context);
  },
});

async function readCard(input: ReadInput, context: ToolCallContext) {
  const runtime = context.runtime;
  const signal = context.signal;
  const scope = await runtime.read(context.openCodeSessionId, input.workspaceId);
  const address: CardAddress = { workspaceId: scope.workspaceId, boardId: input.boardId, cardId: input.cardId };
  const query = resourceQuery(input);

  switch (input.action) {
    case "get": {
      const location = await locationFor(scope, input.boardId, input.cardId, input.listId, signal);
      return scope.sdk.cards.get(location, { signal });
    }
    case "details":
      return scope.sdk.cards.details(address, { signal });
    case "projection":
      return scope.sdk.cards.projection(
        address,
        {
          ...(input.include ? { include: input.include.join(",") } : {}),
          view: input.view,
        },
        { signal },
      );
    case "activity":
      return scope.sdk.cards.activity(address, input.before, { signal });
    case "checklist_list":
      return scope.sdk.cards.checklists(address, query, { signal });
    case "checklist_get":
      return scope.sdk.cards.checklist(address, input.checklistId, { signal });
    case "checklist_item_list":
      return scope.sdk.cards.checklistItems(address, input.checklistId, query, { signal });
    case "checklist_item_get":
      return scope.sdk.cards.checklistItem(address, input.checklistId, input.itemId, { signal });
    case "comment_list":
      return scope.sdk.cards.comments(address, query, { signal });
    case "comment_get":
      return scope.sdk.cards.comment(address, input.commentId, { signal });
    case "dependency_list":
      return scope.sdk.cards.dependencies(address, query, { signal });
    case "dependency_get":
      return scope.sdk.cards.dependency(address, input.dependencyId, { signal });
    case "attachment_list":
      return scope.sdk.cards.attachments(address, query, { signal });
    case "attachment_get":
      return scope.sdk.cards.attachment(address, input.attachmentId, { signal });
    case "attachment_url":
      return { url: scope.sdk.cards.attachmentUrl(address, input.attachmentId, input.inline) };
    case "attachment_download": {
      const response = await scope.sdk.cards.downloadAttachment(address, input.attachmentId, {
        ...(input.range ? { range: input.range } : {}),
        signal,
      });
      const target = localPath(runtime.locationPath, input.path);
      await mkdir(dirname(target), { recursive: true });
      const body = Buffer.from(await response.arrayBuffer());
      await writeFile(target, body);
      return {
        path: target,
        bytes: body.byteLength,
        contentType: response.headers.get("content-type"),
      };
    }
  }
}

async function writeCard(input: WriteInput, context: ToolCallContext) {
  const runtime = context.runtime;
  const signal = context.signal;
  const scope = await runtime.write(context.openCodeSessionId, input.workspaceId);

  if (input.action === "bulk") {
    return scope.sdk.cards.bulk(
      { workspaceId: scope.workspaceId, boardId: input.boardId },
      { action: input.bulkAction, cards: input.cards },
      { key: input.idempotencyKey, signal },
    );
  }

  if (input.action === "create") {
    return scope.workspace
      .board(input.boardId)
      .list(input.listId)
      .cards.create(input.title, { key: input.idempotencyKey, signal });
  }

  const address: CardAddress = { workspaceId: scope.workspaceId, boardId: input.boardId, cardId: input.cardId };
  const options = { sessionId: scope.sessionId, signal };

  if (input.action === "duplicate") {
    return scope.sdk.cards.duplicate(address, input.revision, input.title, { key: input.idempotencyKey, signal });
  }

  if (input.action === "command") {
    return scope.sdk.cards.command(address, input.revision, input.command, options);
  }

  if (input.action === "attachment_upload") {
    const source = localPath(runtime.locationPath, input.path);
    const data = await readFile(source);
    const file = new File([new Uint8Array(data)], input.name ?? basename(source), { type: mimeType(source) });
    return scope.sdk.cards.uploadAttachment(address, input.revision, file, {
      key: input.idempotencyKey,
      signal,
    });
  }

  const location = await locationFor(scope, input.boardId, input.cardId, input.listId, signal);
  const card = scope.sdk.cards;

  switch (input.action) {
    case "edit":
      return card.edit(location, input.revision, input.title, options);
    case "archive":
      return card.archive(location, input.revision, options);
    case "restore":
      return card.restore(location, input.revision, options);
    case "move":
      return card.move(location, input.revision, input.beforeId, input.destinationListId, options);
    case "complete":
      return card.complete(location, input.revision, input.completed, options);
    case "description_set":
      return card.setDescription(address, input.revision, description(input), options);
    case "description_block_replace":
      return card.replaceDescriptionBlock(address, input.revision, input.index, description(input), options);
    case "dates_set":
      return card.setDates(address, input.revision, input.startDate ?? null, input.dueDate ?? null, options);
    case "cover_set":
      return card.setCover(address, input.revision, input.cover, options);
    case "label_set":
      return card.setLabel(address, input.revision, input.labelId, input.selected, options);
    case "field_set":
      return card.setField(address, input.revision, input.fieldId, input.value, options);
    case "checklist_create":
      return card.createChecklist(address, input.revision, input.title, options);
    case "checklist_edit":
      return card.editChecklist(address, input.revision, input.checklistId, input.title, options);
    case "checklist_archive":
      return card.archiveChecklist(address, input.revision, input.checklistId, input.archived, options);
    case "checklist_item_create":
      return card.createChecklistItem(address, input.revision, input.checklistId, input.title, options);
    case "checklist_item_edit":
      return card.editChecklistItem(
        address,
        input.revision,
        input.checklistId,
        input.itemId,
        input.title,
        input.completed,
        options,
      );
    case "checklist_item_archive":
      return card.archiveChecklistItem(
        address,
        input.revision,
        input.checklistId,
        input.itemId,
        input.archived,
        options,
      );
    case "checklist_item_move":
      return card.moveChecklistItem(address, input.revision, input.checklistId, input.itemId, input.beforeId, options);
    case "comment_create":
      return card.createComment(address, input.revision, input.body, input.mentionIds, options);
    case "comment_edit":
      return card.editComment(address, input.revision, input.commentId, input.body, input.mentionIds, options);
    case "comment_archive":
      return card.archiveComment(address, input.revision, input.commentId, input.archived, options);
    case "dependency_create":
      return card.createDependency(address, input.revision, input.targetId, input.relationship, options);
    case "dependency_archive":
      return card.archiveDependency(address, input.revision, input.dependencyId, input.archived, options);
    case "artifact_set":
      return card.setArtifact(address, input.revision, input.artifactId, input.selected, options);
    case "attachment_archive":
      return card.archiveAttachment(address, input.revision, input.attachmentId, input.archived, options);
  }
}

const mimeTypes: Record<string, string> = {
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".md": "text/markdown",
  ".mp4": "video/mp4",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".webm": "video/webm",
  ".webp": "image/webp",
  ".zip": "application/zip",
};

function mimeType(path: string) {
  return mimeTypes[extname(path).toLowerCase()] ?? "application/octet-stream";
}
