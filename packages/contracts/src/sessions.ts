import { z } from "zod";
import { actorSchema } from "./actors.js";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

export const startSessionSchema = z.strictObject({ hostId: resourceIdSchema.optional() });

const state = z.enum(["active", "ended"]);
export const sessionSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  actorId: resourceIdSchema,
  hostId: resourceIdSchema.nullable().optional(),
  actorName: z.string().min(1),
  actorAvatar: actorSchema.shape.avatar.optional(),
  startedAt: utcTimestampSchema,
  endedAt: utcTimestampSchema.nullable(),
  state,
  revision: revisionSchema,
});
export const sessionPageSchema = pageSchema(sessionSchema);
export const sessionPageQuerySchema = pageQuerySchema.extend({
  state: state.optional(),
  actorId: resourceIdSchema.optional(),
  actorType: actorSchema.shape.type.optional(),
});

export type Session = z.infer<typeof sessionSchema>;
export type SessionPageQuery = Partial<z.output<typeof sessionPageQuerySchema>>;

const operationalState = z.enum(["working", "idle", "blocked", "waiting"]);
const operationalSource = z.strictObject({
  integration: z.string().trim().min(1).max(120),
  version: z.string().trim().min(1).max(50).optional(),
});
export const reportSessionStatusSchema = z.strictObject({
  state: operationalState,
  source: operationalSource,
  revision: z.int().nonnegative(),
});
export const sessionOperationalStatusSchema = reportSessionStatusSchema.extend({
  revision: revisionSchema,
  sessionId: resourceIdSchema,
  actorId: resourceIdSchema,
  reportedAt: utcTimestampSchema,
});
export const sessionStatusSnapshotSchema = z.object({ status: sessionOperationalStatusSchema.nullable() });
export type ReportSessionStatus = z.infer<typeof reportSessionStatusSchema>;
