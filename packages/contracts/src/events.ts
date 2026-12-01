import { z } from "zod";
import { actorSchema } from "./actors.js";
import { resourceIdSchema, utcTimestampSchema } from "./common.js";

export const eventCursorSchema = z.number().int().nonnegative();
export const workspaceCursorSchema = z.object({ sequence: eventCursorSchema });

export const eventActorSchema = actorSchema.pick({ id: true, type: true, name: true, avatar: true });

export const eventEnvelopeSchema = z.object({
  eventId: resourceIdSchema,
  workspaceId: resourceIdSchema,
  sequence: z.number().int().positive(),
  type: z.string().min(1),
  version: z.number().int().positive(),
  actorId: resourceIdSchema,
  actor: eventActorSchema.optional(),
  sessionId: resourceIdSchema.nullable(),
  entityId: resourceIdSchema,
  occurredAt: utcTimestampSchema,
  payload: z.record(z.string(), z.json()),
});

export const workspaceHistoryQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  actorId: resourceIdSchema.optional(),
  entityId: resourceIdSchema.optional(),
  sessionId: resourceIdSchema.optional(),
  type: z.string().trim().min(1).max(100).optional(),
});
export const workspaceHistoryPageSchema = z.object({
  items: z.array(eventEnvelopeSchema.omit({ payload: true })),
  nextCursor: eventCursorSchema.positive().nullable(),
});

export const workspaceSubscriptionSchema = z.strictObject({
  type: z.literal("subscribe"),
  after: eventCursorSchema,
  presence: z.literal(true).optional(),
  token: z.string().min(1).max(256).optional(),
});

export const workspaceStreamMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("events"), events: z.array(eventEnvelopeSchema).min(1).max(128) }),
  z.object({ type: z.literal("presence"), agents: z.array(eventActorSchema) }),
  z.object({ type: z.literal("ready"), sequence: eventCursorSchema }),
  z.object({ type: z.literal("reset"), sequence: eventCursorSchema }),
]);

export type EventActor = z.infer<typeof eventActorSchema>;
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
export type WorkspaceStreamMessage = z.infer<typeof workspaceStreamMessageSchema>;
export type WorkspaceHistoryQuery = Partial<z.output<typeof workspaceHistoryQuerySchema>>;
