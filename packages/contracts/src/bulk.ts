import { z } from "zod";
import { resourceIdSchema, revisionSchema } from "./common.js";
import { cardSchema } from "./kanban.js";

export const bulkCardActionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("move"), listId: resourceIdSchema }),
  z.strictObject({ type: z.literal("complete"), completed: z.boolean() }),
  z.strictObject({ type: z.literal("archive") }),
  z.strictObject({ type: z.literal("label"), labelId: resourceIdSchema, selected: z.boolean() }),
]);
export const bulkCardsSchema = z.strictObject({
  action: bulkCardActionSchema,
  cards: z
    .array(z.strictObject({ id: resourceIdSchema, revision: revisionSchema }))
    .min(1)
    .max(100),
});
export const bulkCardsResultSchema = z.object({ cards: z.array(cardSchema) });

export type BulkCardAction = z.infer<typeof bulkCardActionSchema>;
export type BulkCardsInput = z.infer<typeof bulkCardsSchema>;
