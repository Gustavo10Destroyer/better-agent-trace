import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";
import { reservationModeSchema } from "./reservations.js";

export const gitCommitSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const pullRequest = z
  .url({ protocol: /^https$/ })
  .max(512)
  .refine((input) => {
    const parsed = URL.parse(input);
    return parsed && !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
  });
export const gitCoordinationMetadataSchema = z.strictObject({
  branch: z.string().min(1).max(255).nullable(),
  worktree: z.string().min(1).max(200),
  head: gitCommitSchema.nullable(),
  baseCommit: gitCommitSchema.nullable(),
  changedPaths: z.array(z.string().min(1).max(512)).max(500),
  pathsTruncated: z.boolean(),
  producedCommits: z.array(gitCommitSchema).max(50),
  pullRequests: z.array(pullRequest).max(20),
});
export const reportGitContextSchema = z.strictObject({
  sessionId: resourceIdSchema,
  repositoryId: resourceIdSchema,
  cardId: resourceIdSchema.optional(),
  revision: z.int().nonnegative(),
  git: gitCoordinationMetadataSchema,
});
export const gitCoordinationContextSchema = reportGitContextSchema.omit({ cardId: true }).extend({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  actorId: resourceIdSchema,
  hostId: resourceIdSchema.nullable(),
  cardId: resourceIdSchema.nullable(),
  revision: revisionSchema,
  updatedAt: utcTimestampSchema,
});
export const gitCoordinationContextPageSchema = pageSchema(gitCoordinationContextSchema);
export const gitContextQuerySchema = pageQuerySchema.extend({
  repositoryId: resourceIdSchema.optional(),
});
export const gitContextConflictsSchema = z.object({
  items: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("worktree"),
        id: resourceIdSchema,
        actorId: resourceIdSchema,
        paths: z.array(z.string()),
      }),
      z.object({
        kind: z.literal("reservation"),
        id: resourceIdSchema,
        actorId: resourceIdSchema,
        paths: z.array(z.string()),
        mode: reservationModeSchema,
      }),
    ]),
  ),
  truncated: z.boolean(),
});
export type GitCoordinationMetadata = z.infer<typeof gitCoordinationMetadataSchema>;
export type GitCoordinationContext = z.infer<typeof gitCoordinationContextSchema>;
export type ReportGitContext = z.infer<typeof reportGitContextSchema>;
export type GitContextQuery = Partial<z.output<typeof gitContextQuerySchema>>;
export type GitContextConflicts = z.infer<typeof gitContextConflictsSchema>;
