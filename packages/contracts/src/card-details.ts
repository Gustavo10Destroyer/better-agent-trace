import { z } from "zod";
import { resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";
import { descriptionInputSchema, descriptionViewSchema } from "./description.js";
import { colorSchema, coverSchema } from "./card-appearance.js";
import { eventCursorSchema } from "./events.js";
import { referenceViewSchema } from "./knowledge.js";
import { cardSchema } from "./kanban.js";

const name = z.string().trim().min(1).max(200);
const text = z.string().trim().min(1).max(20_000);
const archive = { archivedAt: utcTimestampSchema.nullable() };
const date = z.iso.date().nullable();

export const attachmentSchema = z.object({
  id: resourceIdSchema,
  name: z.string().min(1),
  mime: z.string().min(1),
  size: z.number().int().nonnegative(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  preview: z.enum(["image", "video"]).nullable(),
  createdAt: utcTimestampSchema,
  ...archive,
});

const checklistItem = z.object({
  id: resourceIdSchema,
  title: name,
  completed: z.boolean(),
  actorId: resourceIdSchema,
  ...archive,
});
const checklist = z.object({ id: resourceIdSchema, title: name, items: z.array(checklistItem), ...archive });
const comment = z.object({
  id: resourceIdSchema,
  body: text,
  actorId: resourceIdSchema,
  actorName: z.string(),
  mentionIds: z.array(resourceIdSchema),
  mentions: z.array(z.object({ id: resourceIdSchema, name: z.string() })),
  createdAt: utcTimestampSchema,
  updatedAt: utcTimestampSchema,
  ...archive,
});
const dependencyType = z.enum(["blocks", "relates"]);
const dependency = z.object({
  id: resourceIdSchema,
  targetId: resourceIdSchema,
  targetTitle: z.string(),
  relationship: dependencyType,
  ...archive,
});

export const fieldTypeSchema = z.enum(["text", "number", "checkbox", "date", "select"]);
export const fieldValueSchema = z.union([z.string().max(20_000), z.number(), z.boolean()]);
export const catalogInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("label"), title: name, color: colorSchema }),
  z.strictObject({ kind: z.literal("field"), title: name, fieldType: fieldTypeSchema, options: z.array(name) }),
]);
export const catalogEntrySchema = z.object({
  id: resourceIdSchema,
  revision: revisionSchema,
  definition: catalogInputSchema,
  ...archive,
});
export const catalogSchema = z.array(catalogEntrySchema);
export const catalogEditSchema = z.strictObject({ revision: revisionSchema, definition: catalogInputSchema });

const status = { archived: z.boolean() };
const checklistId = { checklistId: resourceIdSchema };
const itemId = { itemId: resourceIdSchema };
const commentId = { commentId: resourceIdSchema };
const commentFields = { body: text, mentionIds: z.array(resourceIdSchema) };
const cardCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("description.set"), value: descriptionInputSchema.nullable() }),
  z.strictObject({
    type: z.literal("description.block.replace"),
    index: z.number().int().nonnegative().describe("Zero-based top-level block position in this card revision."),
    value: descriptionInputSchema.describe("A Markdown or Tiptap document containing exactly one block."),
  }),
  z.strictObject({ type: z.literal("dates.set"), startDate: date, dueDate: date }),
  z.strictObject({ type: z.literal("cover.set"), value: coverSchema.nullable() }),
  z.strictObject({ type: z.literal("label.set"), labelId: resourceIdSchema, selected: z.boolean() }),
  z.strictObject({ type: z.literal("field.set"), fieldId: resourceIdSchema, value: fieldValueSchema.nullable() }),
  z.strictObject({ type: z.literal("checklist.create"), title: name }),
  z.strictObject({ type: z.literal("checklist.edit"), ...checklistId, title: name }),
  z.strictObject({ type: z.literal("checklist.archive"), ...checklistId, ...status }),
  z.strictObject({ type: z.literal("checklistItem.create"), ...checklistId, title: name }),
  z.strictObject({
    type: z.literal("checklistItem.edit"),
    ...checklistId,
    ...itemId,
    title: name,
    completed: z.boolean(),
  }),
  z.strictObject({ type: z.literal("checklistItem.archive"), ...checklistId, ...itemId, ...status }),
  z.strictObject({
    type: z.literal("checklistItem.move"),
    ...checklistId,
    ...itemId,
    beforeId: resourceIdSchema.nullable(),
  }),
  z.strictObject({ type: z.literal("comment.create"), ...commentFields }),
  z.strictObject({ type: z.literal("comment.edit"), ...commentId, ...commentFields }),
  z.strictObject({ type: z.literal("comment.archive"), ...commentId, ...status }),
  z.strictObject({ type: z.literal("dependency.create"), targetId: resourceIdSchema, relationship: dependencyType }),
  z.strictObject({ type: z.literal("dependency.archive"), dependencyId: resourceIdSchema, ...status }),
  z.strictObject({ type: z.literal("artifact.set"), artifactId: resourceIdSchema, selected: z.boolean() }),
  z.strictObject({ type: z.literal("attachment.archive"), attachmentId: resourceIdSchema, ...status }),
]);
export const cardCommandSchema = z.strictObject({ revision: revisionSchema, command: cardCommand });
export const cardDetailsSchema = z.object({
  card: cardSchema,
  description: descriptionViewSchema.nullable(),
  startDate: date,
  dueDate: date,
  cover: coverSchema.nullable(),
  labelIds: z.array(resourceIdSchema),
  fields: z.record(z.string(), fieldValueSchema),
  checklists: z.array(checklist),
  comments: z.array(comment),
  dependencies: z.array(dependency),
  attachments: z.array(attachmentSchema),
  artifacts: z.array(referenceViewSchema).optional(),
});
export const cardActivityQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const cardActivityPageSchema = z.object({
  items: z.array(
    z.object({
      eventId: resourceIdSchema,
      actorName: z.string(),
      type: z.string(),
      occurredAt: utcTimestampSchema,
    }),
  ),
  nextCursor: eventCursorSchema.nullable(),
});
export const attachmentUploadSchema = z.object({ card: cardSchema, attachment: attachmentSchema });

export type BoardAddress = { workspaceId: string; boardId: string };
export type CardAddress = BoardAddress & { cardId: string };
export type CardCommand = z.infer<typeof cardCommand>;
export type CardDetails = z.infer<typeof cardDetailsSchema>;
export type CardAttachment = z.infer<typeof attachmentSchema>;
export type CatalogInput = z.infer<typeof catalogInputSchema>;
export type CatalogEntry = z.infer<typeof catalogEntrySchema>;
export type FieldValue = z.infer<typeof fieldValueSchema>;
