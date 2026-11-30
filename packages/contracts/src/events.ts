import { z } from "zod";
import { resourceIdSchema, utcTimestampSchema } from "./common.js";

export const eventCursorSchema = z.number().int().nonnegative();

export const eventEnvelopeSchema = z.object({
  eventId: resourceIdSchema,
  workspaceId: resourceIdSchema,
  sequence: z.number().int().positive(),
  type: z.string().min(1),
  version: z.number().int().positive(),
  actorId: resourceIdSchema,
  sessionId: resourceIdSchema.nullable(),
  entityId: resourceIdSchema,
  occurredAt: utcTimestampSchema,
  payload: z.record(z.string(), z.json()),
});

export const workspaceSubscriptionSchema = z.strictObject({
  type: z.literal("subscribe"),
  after: eventCursorSchema,
  token: z.string().min(1).max(256).optional(),
});

export const workspaceStreamMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("events"), events: z.array(eventEnvelopeSchema).min(1).max(128) }),
  z.object({ type: z.literal("ready"), sequence: eventCursorSchema }),
  z.object({ type: z.literal("reset"), sequence: eventCursorSchema }),
]);

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
export type WorkspaceStreamMessage = z.infer<typeof workspaceStreamMessageSchema>;
