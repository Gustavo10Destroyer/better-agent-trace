import { z } from "zod";

import { resourceIdSchema, utcTimestampSchema } from "./common.js";

export * from "./common.js";
export * from "./actors.js";
export * from "./workspaces.js";
export * from "./sessions.js";
export * from "./kanban.js";

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
    requestId: z.string().min(1),
  }),
});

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

export const healthSchema = z.object({ status: z.literal("ok") });

export type ApiError = z.infer<typeof apiErrorSchema>;
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;
export type Health = z.infer<typeof healthSchema>;
