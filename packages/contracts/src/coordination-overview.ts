import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, utcTimestampSchema } from "./common.js";
import { conversationMemberSchema } from "./messaging.js";
import { reportSessionStatusSchema } from "./sessions.js";
import { actorSchema } from "./actors.js";
import { eventCursorSchema } from "./events.js";
import { taskSummarySchema } from "./tasks.js";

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
export const coordinationContextQuerySchema = z.strictObject({ sessionId: resourceIdSchema.optional() });
export const coordinationContextSchema = z.object({
  actor: actorSchema.pick({ id: true, name: true, type: true }),
  workspace: z.object({ id: resourceIdSchema, name: z.string() }),
  session: z
    .object({ id: resourceIdSchema, state: z.enum(["active", "ended"]), hostId: resourceIdSchema.nullable() })
    .nullable(),
  task: taskSummarySchema
    .pick({
      cardId: true,
      boardId: true,
      title: true,
      revision: true,
      state: true,
      progress: true,
      priority: true,
      blocker: true,
      blockedBy: true,
      lease: true,
    })
    .nullable(),
  checkpoint: z.object({ id: resourceIdSchema, objective: z.string() }).nullable(),
  activeAgents: count,
  availableTasks: count,
  pendingMessages: count,
  unreadMentions: count,
  resourceConflicts: count,
  cursor: z.object({ public: eventCursorSchema, private: eventCursorSchema }),
});
export type CoordinationParticipant = z.infer<typeof coordinationParticipantSchema>;
export type CoordinationParticipantQuery = Partial<z.output<typeof coordinationParticipantQuerySchema>>;
export const coordinationWorkspaceParamsSchema = z.object({ workspaceId: resourceIdSchema });
