import { z } from "zod";
import { pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

const name = z.string().trim().min(1).max(120);
const avatar = z
  .url({ protocol: /^https?$/, hostname: z.regexes.domain })
  .max(2048)
  .nullable();

export const actorSchema = z.object({
  id: resourceIdSchema,
  type: z.enum(["human", "agent", "system"]),
  name,
  avatar,
  createdAt: utcTimestampSchema,
  updatedAt: utcTimestampSchema,
  revision: revisionSchema,
  isHost: z.boolean().optional(),
  limitedToWorkspaces: z.boolean().optional(),
});
export const actorPageSchema = pageSchema(actorSchema);

export const registerAgentSchema = z.strictObject({ name, avatar: avatar.optional() });
export const editActorSchema = z.strictObject({ name, avatar, revision: revisionSchema });
export const agentTokenSchema = z.string().regex(/^at_agent_[\w-]{43}$/);
export const humanTokenSchema = z.string().regex(/^at_user_[\w-]{43}$/);
export const hostTokenSchema = z.string().regex(/^at_host_[\w-]{43}$/);
export const browserLoginSchema = z.strictObject({ token: z.union([hostTokenSchema, humanTokenSchema]) });
export const browserLogoutSchema = z.object({ ok: z.literal(true) });
export const agentRegistrationSchema = z.object({ actor: actorSchema, token: agentTokenSchema });

export type Actor = z.infer<typeof actorSchema>;
export type RegisterAgent = z.input<typeof registerAgentSchema>;
export type EditActor = z.input<typeof editActorSchema>;
