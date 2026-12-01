import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

const title = z.string().trim().min(1).max(200);
const kind = z.enum(["card", "board"]);
export const duplicateCollectionSchema = z.strictObject({ title, revision: revisionSchema });
export const templateSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  actorId: resourceIdSchema,
  kind,
  title,
  version: z.literal(1),
  revision: revisionSchema,
  createdAt: utcTimestampSchema,
  archivedAt: utcTimestampSchema.nullable(),
});
export const templatePageSchema = pageSchema(templateSchema);
export const templateQuerySchema = pageQuerySchema.extend({
  kind: kind.optional(),
  status: z.enum(["active", "archived"]).default("active"),
});
export const templateSourceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("board"), boardId: resourceIdSchema }),
  z.strictObject({ kind: z.literal("card"), boardId: resourceIdSchema, cardId: resourceIdSchema }),
]);
export const createTemplateSchema = z.strictObject({ title, revision: revisionSchema, source: templateSourceSchema });
export const useTemplateSchema = z.strictObject({
  title,
  revision: revisionSchema,
  destination: z
    .strictObject({
      boardId: resourceIdSchema,
      listId: resourceIdSchema,
    })
    .optional(),
});

export type Template = z.infer<typeof templateSchema>;
export type TemplatePageQuery = Partial<z.output<typeof templateQuerySchema>>;
export type CreateTemplate = z.infer<typeof createTemplateSchema>;
export type UseTemplate = z.infer<typeof useTemplateSchema>;
