import { z } from "zod";
import { actorSchema } from "./actors.js";
import { resourceIdSchema, utcTimestampSchema } from "./common.js";

export const presenceConnectionSchema = z.object({
  hostId: resourceIdSchema.optional(),
  hostName: z.string().min(1).optional(),
  sessionId: resourceIdSchema.optional(),
});
export const participantPresenceSchema = z.object({
  actor: actorSchema.pick({ id: true, type: true, name: true, avatar: true }),
  connectedAt: utcTimestampSchema,
  connections: z.array(presenceConnectionSchema),
});
export const workspacePresenceSchema = z.object({
  version: z.literal(2),
  participants: z.array(participantPresenceSchema),
});
export type PresenceConnection = z.infer<typeof presenceConnectionSchema>;
export type ParticipantPresence = z.infer<typeof participantPresenceSchema>;
export type WorkspacePresenceSnapshot = z.infer<typeof workspacePresenceSchema>;
