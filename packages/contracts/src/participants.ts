import { z } from "zod";
import { actorSchema, agentTokenSchema, humanTokenSchema, registerAgentSchema } from "./actors.js";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

export const workspaceRoleSchema = z.enum(["viewer", "editor"]);
const memberships = z
  .array(z.strictObject({ workspaceId: resourceIdSchema, role: workspaceRoleSchema }))
  .refine((entries) => new Set(entries.map(({ workspaceId }) => workspaceId)).size === entries.length, {
    message: "Each workspace may be assigned once.",
  });
const participantFields = {
  ...registerAgentSchema.shape,
  identifier: z.string().trim().max(120).default(""),
  description: z.string().trim().max(2_000).default(""),
  integration: z.string().trim().max(120).default(""),
  ownerId: resourceIdSchema.nullable().default(null),
  memberships: memberships.default([]),
};
export const createParticipantSchema = z.strictObject({
  ...participantFields,
  type: z.enum(["human", "agent"]),
});
export const editParticipantSchema = z.strictObject({
  ...participantFields,
  revision: revisionSchema,
  limitedToWorkspaces: z.boolean(),
});
export const participantSchema = actorSchema.extend({
  type: z.enum(["human", "agent"]),
  identifier: z.string(),
  description: z.string(),
  integration: z.string(),
  ownerId: resourceIdSchema.nullable(),
  deactivatedAt: utcTimestampSchema.nullable(),
  lastConnectedAt: utcTimestampSchema.nullable(),
  lastActivityAt: utcTimestampSchema.nullable(),
  hasCredential: z.boolean(),
  memberships,
});
export const participantPageSchema = pageSchema(participantSchema);
export const participantQuerySchema = pageQuerySchema.extend({ type: participantSchema.shape.type });
export const participantStatusSchema = z.strictObject({ revision: revisionSchema, active: z.boolean() });
export const participantCredentialSchema = z.object({
  participant: participantSchema,
  token: z.union([agentTokenSchema, humanTokenSchema]),
});
export type Participant = z.infer<typeof participantSchema>;
export type CreateParticipant = z.input<typeof createParticipantSchema>;
export type EditParticipant = z.input<typeof editParticipantSchema>;
export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;
