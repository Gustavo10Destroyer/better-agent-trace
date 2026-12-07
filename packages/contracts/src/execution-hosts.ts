import { z } from "zod";
import { pageSchema, resourceIdSchema, utcTimestampSchema } from "./common.js";

export const executionPlatformSchema = z.enum(["posix", "win32"]);
export const createExecutionHostSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  platform: executionPlatformSchema,
});
export const executionHostSchema = createExecutionHostSchema.extend({
  id: resourceIdSchema,
  local: z.boolean(),
  createdAt: utcTimestampSchema,
});
export const executionHostPageSchema = pageSchema(executionHostSchema);
export const executionHostGrantSchema = z.object({
  hostId: resourceIdSchema,
  actorId: resourceIdSchema,
  grantedAt: utcTimestampSchema,
  revokedAt: utcTimestampSchema.nullable(),
});
export const executionHostGrantPageSchema = pageSchema(executionHostGrantSchema);
export type CreateExecutionHost = z.infer<typeof createExecutionHostSchema>;
export type ExecutionHost = z.infer<typeof executionHostSchema>;
export type ExecutionPlatform = z.infer<typeof executionPlatformSchema>;
