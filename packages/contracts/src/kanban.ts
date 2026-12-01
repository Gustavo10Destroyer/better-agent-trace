import { z } from "zod";
import { cardPreviewSchema } from "./card-appearance.js";
import { resourceIdSchema, revisionSchema, utcTimestampSchema, versionInputSchema } from "./common.js";

const title = z.string().trim().min(1).max(200);
const baseItem = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  title,
  revision: revisionSchema,
  createdAt: utcTimestampSchema,
  updatedAt: utcTimestampSchema,
  archivedAt: utcTimestampSchema.nullable(),
});
export const boardSchema = baseItem.extend({
  kind: z.literal("board"),
  parentId: z.null(),
  completed: z.literal(false),
});
export const listSchema = baseItem.extend({
  kind: z.literal("list"),
  parentId: resourceIdSchema,
  completed: z.literal(false),
});
export const cardSchema = baseItem.extend({
  kind: z.literal("card"),
  parentId: resourceIdSchema,
  completed: z.boolean(),
  preview: cardPreviewSchema.optional(),
});
export const kanbanItemSchema = z.discriminatedUnion("kind", [boardSchema, listSchema, cardSchema]);

const kanbanCursor = z
  .string()
  .regex(/^\d{1,16}\.[\da-f-]{36}$/i)
  .max(53);
export const kanbanPageQuerySchema = z.object({
  cursor: kanbanCursor.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(["active", "archived"]).default("active"),
});
export const kanbanPageSchema = z.object({ items: z.array(kanbanItemSchema), nextCursor: kanbanCursor.nullable() });
export const kanbanSnapshotSchema = z.object({
  sequence: z.number().int().nonnegative(),
  boards: z.array(boardSchema),
  board: boardSchema.nullable(),
  lanes: z.array(z.object({ list: listSchema, cards: z.array(cardSchema) })),
});
export const createKanbanItemSchema = z.strictObject({ title });
export const editKanbanItemSchema = versionInputSchema.extend({ title });
export const reorderKanbanItemSchema = versionInputSchema.extend({ beforeId: resourceIdSchema.nullable() });
export const moveCardSchema = reorderKanbanItemSchema.extend({ destinationListId: resourceIdSchema });
export const completeCardSchema = versionInputSchema.extend({ completed: z.boolean() });

export type KanbanScope =
  | { workspaceId: string; kind: "board" }
  | { workspaceId: string; kind: "list"; boardId: string }
  | { workspaceId: string; kind: "card"; boardId: string; listId: string };
export type KanbanItem = z.infer<typeof kanbanItemSchema>;
export type KanbanBoard = z.infer<typeof boardSchema>;
export type KanbanList = z.infer<typeof listSchema>;
export type KanbanCard = z.infer<typeof cardSchema>;
export type KanbanSnapshot = z.infer<typeof kanbanSnapshotSchema>;
export type KanbanPageQuery = Partial<z.output<typeof kanbanPageQuerySchema>>;
