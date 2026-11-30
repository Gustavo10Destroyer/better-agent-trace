import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

const state = z.enum(["active", "ended"]);
export const sessionSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  actorId: resourceIdSchema,
  actorName: z.string().min(1),
  startedAt: utcTimestampSchema,
  endedAt: utcTimestampSchema.nullable(),
  state,
  revision: revisionSchema,
});
export const sessionPageSchema = pageSchema(sessionSchema);
export const sessionPageQuerySchema = pageQuerySchema.extend({ state: state.optional() });

export type Session = z.infer<typeof sessionSchema>;
export type SessionPageQuery = Partial<z.output<typeof sessionPageQuerySchema>>;
