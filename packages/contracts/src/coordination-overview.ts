import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, utcTimestampSchema } from "./common.js";
import { conversationMemberSchema } from "./messaging.js";
import { reportSessionStatusSchema } from "./sessions.js";

export const coordinationParticipantSchema = conversationMemberSchema.extend({
  integration: z.string(),
  lastActivityAt: utcTimestampSchema.nullable(),
  state: reportSessionStatusSchema.shape.state.nullable(),
});
export const coordinationParticipantPageSchema = pageSchema(coordinationParticipantSchema);
export const coordinationParticipantQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().min(1).max(120).optional(),
});
const count = z.int().nonnegative();
export const coordinationOverviewSchema = z.object({
  tasks: z.object({ available: count, running: count, blocked: count }),
  inbox: z.object({ pending: count, mentions: count }),
  conflicts: count,
  agents: z.object({ connected: count, working: count, idle: count, blocked: count, waiting: count }),
});
export type CoordinationParticipant = z.infer<typeof coordinationParticipantSchema>;
export type CoordinationParticipantQuery = Partial<z.output<typeof coordinationParticipantQuerySchema>>;
export const coordinationWorkspaceParamsSchema = z.object({ workspaceId: resourceIdSchema });
