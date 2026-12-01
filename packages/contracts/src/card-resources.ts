import { z } from "zod";
import { attachmentSchema, cardDetailsSchema, catalogEntrySchema, fieldValueSchema } from "./card-details.js";
import { pageQuerySchema, pageSchema, resourceIdSchema } from "./common.js";

export const cardExpansionSchema = z.enum([
  "description",
  "checklists",
  "comments",
  "labels",
  "fields",
  "dependencies",
  "attachments",
  "artifacts",
]);
export const cardProjectionQuerySchema = z.object({
  include: z
    .string()
    .max(160)
    .refine((value) => value.split(",").every((key) => cardExpansionSchema.safeParse(key).success))
    .describe(
      "Comma-separated sections: description, checklists, comments, labels, fields, dependencies, attachments, artifacts.",
    )
    .optional(),
  view: z.enum(["compact", "full"]).default("compact"),
});
export const cardProjectionSchema = cardDetailsSchema.partial().required({
  card: true,
  startDate: true,
  dueDate: true,
  cover: true,
});
export type CardProjection = z.infer<typeof cardProjectionSchema>;
export type CardProjectionQuery = z.input<typeof cardProjectionQuerySchema>;

export const resourceStatusSchema = z.enum(["active", "archived", "all"]);
export const cardResourcesQuerySchema = pageQuerySchema.extend({ status: resourceStatusSchema.default("active") });
export const checklistItemSchema = cardDetailsSchema.shape.checklists.element.shape.items.element.extend({
  rank: z.number().int().positive(),
});
export const checklistSummarySchema = cardDetailsSchema.shape.checklists.element.omit({ items: true }).extend({
  progress: z.object({ completed: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
});
export const cardCommentSchema = cardDetailsSchema.shape.comments.element;
export const cardCommentSummarySchema = cardCommentSchema.omit({ body: true, mentions: true, mentionIds: true });
export const cardDependencySchema = cardDetailsSchema.shape.dependencies.element;
export const cardFieldSchema = catalogEntrySchema.extend({ value: fieldValueSchema });
export const checklistPageSchema = pageSchema(checklistSummarySchema);
export const cardCommentPageSchema = pageSchema(cardCommentSummarySchema);
export const cardDependencyPageSchema = pageSchema(cardDependencySchema);
export const cardAttachmentPageSchema = pageSchema(attachmentSchema);
export const catalogPageSchema = pageSchema(catalogEntrySchema);

const rankedCursor = z
  .string()
  .regex(/^\d{1,16}\.[\da-f-]{36}$/i)
  .refine((value) => {
    const [rank, id] = value.split(".");
    return Number(rank) > 0 && Number.isSafeInteger(Number(rank)) && resourceIdSchema.safeParse(id).success;
  });
export const checklistItemsQuerySchema = cardResourcesQuerySchema.extend({ cursor: rankedCursor.optional() });
export const checklistItemsPageSchema = z.object({
  items: z.array(checklistItemSchema),
  nextCursor: rankedCursor.nullable(),
});
export type CardResourcesQuery = Partial<z.output<typeof cardResourcesQuerySchema>>;
