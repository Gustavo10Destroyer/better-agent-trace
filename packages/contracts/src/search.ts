import { z } from "zod";
import { resourceIdSchema } from "./common.js";

export const searchKindSchema = z.enum([
  "workspace",
  "board",
  "list",
  "card",
  "trace",
  "checkpoint",
  "artifact",
  "template",
]);
const cursor = z.string().regex(/^[0-2]\.[\da-f-]{36}$/i);
export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(200),
  workspaceId: resourceIdSchema.optional(),
  boardId: resourceIdSchema.optional(),
  kind: searchKindSchema.optional(),
  status: z.enum(["active", "archived", "all"]).default("active"),
  completion: z.enum(["open", "done"]).optional(),
  cursor: cursor.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const searchResultSchema = z.object({
  id: resourceIdSchema,
  kind: searchKindSchema,
  title: z.string(),
  workspaceId: resourceIdSchema,
  workspaceTitle: z.string(),
  workspaceArchived: z.boolean(),
  boardId: resourceIdSchema.nullable(),
  boardTitle: z.string().nullable(),
  listId: resourceIdSchema.nullable(),
  archived: z.boolean(),
  completed: z.boolean().nullable(),
});
export const searchPageSchema = z.object({ items: z.array(searchResultSchema), nextCursor: cursor.nullable() });

export type SearchKind = z.infer<typeof searchKindSchema>;
export type SearchQuery = z.input<typeof searchQuerySchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;
