import { z } from "zod";
import { actorSchema } from "./actors.js";
import { resourceIdSchema, utcTimestampSchema } from "./common.js";
import { workspacePresenceSchema } from "./presence.js";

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

export const agentHistoryQuerySchema = workspaceHistoryQuerySchema.pick({ limit: true }).extend({
  workspaceId: resourceIdSchema.optional(),
  cursor: resourceIdSchema.optional(),
});
export const agentHistoryItemSchema = eventEnvelopeSchema.omit({ payload: true }).extend({
  actor: eventActorSchema,
  workspaceName: z.string().min(1),
  entityName: z.string().nullable(),
});
export const agentHistoryPageSchema = z.object({
  items: z.array(agentHistoryItemSchema),
  nextCursor: resourceIdSchema.nullable(),
});

export const workspaceSubscriptionSchema = z.strictObject({
  type: z.literal("subscribe"),
  after: eventCursorSchema,
  privateAfter: eventCursorSchema.optional(),
  presence: z.literal(true).optional(),
  presenceVersion: z.literal(2).optional(),
  hostId: resourceIdSchema.optional(),
  sessionId: resourceIdSchema.optional(),
  token: z.string().min(1).max(256).optional(),
});

export const workspaceStreamMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("events"), events: z.array(eventEnvelopeSchema).min(1).max(128) }),
  z.object({ type: z.literal("private.events"), events: z.array(eventEnvelopeSchema).min(1).max(128) }),
  z.object({ type: z.literal("private.ready"), sequence: eventCursorSchema }),
  z.object({ type: z.literal("private.reset"), sequence: eventCursorSchema }),
  z.object({ type: z.literal("presence"), agents: z.array(eventActorSchema) }),
  workspacePresenceSchema.extend({ type: z.literal("participants.presence") }),
  z.object({ type: z.literal("ready"), sequence: eventCursorSchema }),
  z.object({ type: z.literal("reset"), sequence: eventCursorSchema }),
]);

export type EventActor = z.infer<typeof eventActorSchema>;
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
export type WorkspaceStreamMessage = z.infer<typeof workspaceStreamMessageSchema>;
export type WorkspaceHistoryQuery = Partial<z.output<typeof workspaceHistoryQuerySchema>>;
export type AgentHistoryQuery = Partial<z.output<typeof agentHistoryQuerySchema>>;
export type AgentHistoryItem = z.infer<typeof agentHistoryItemSchema>;
