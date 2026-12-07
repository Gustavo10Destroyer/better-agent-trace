import { z } from "zod";
import { resourceIdSchema, revisionSchema, utcTimestampSchema, versionInputSchema } from "./common.js";
import { createKanbanItemSchema } from "./kanban.js";

export const taskStateSchema = z.enum([
  "available",
  "claimed",
  "in_progress",
  "blocked",
  "waiting",
  "ready_for_review",
  "completed",
  "cancelled",
]);
export const taskPrioritySchema = z.enum(["urgent", "high", "normal", "low"]);
const capability = z.string().trim().min(1).max(120);
const desiredCapabilities = z.array(capability).max(30);
const percentage = z.int().min(0).max(100);
const requirements = z.array(z.string().trim().min(1).max(200)).max(30);
const reason = z.string().trim().min(1).max(4000);
const note = z.string().trim().min(1).max(20_000);

export const taskLeaseSchema = z.object({
  id: resourceIdSchema,
  actorId: resourceIdSchema,
  sessionId: resourceIdSchema,
  acquiredAt: utcTimestampSchema,
  expiresAt: utcTimestampSchema,
});
export const taskLeaseHistoryItemSchema = taskLeaseSchema.extend({
  endedAt: utcTimestampSchema.nullable(),
  endReason: z
    .enum([
      "expired",
      "session_ended",
      "archived",
      "released",
      "review_requested",
      "completed",
      "cancelled",
      "transferred",
    ])
    .nullable(),
});
export const taskSummarySchema = z.object({
  cardId: resourceIdSchema,
  workspaceId: resourceIdSchema,
  boardId: resourceIdSchema,
  boardTitle: z.string(),
  workspaceName: z.string(),
  listId: resourceIdSchema,
  title: z.string(),
  published: z.boolean(),
  revision: revisionSchema,
  state: taskStateSchema,
  priority: taskPrioritySchema,
  requirements,
  desiredCapabilities,
  assignedActorId: resourceIdSchema.nullable(),
  parentCardId: resourceIdSchema.nullable(),
  progress: percentage,
  blockedBy: z.int().nonnegative(),
  blocker: reason.nullable(),
  checkpointId: resourceIdSchema.nullable(),
  lease: taskLeaseSchema.nullable(),
  updatedAt: utcTimestampSchema,
});
export const taskDelegationSchema = z.object({
  id: resourceIdSchema,
  fromActorId: resourceIdSchema,
  toActorId: resourceIdSchema,
  leaseId: resourceIdSchema,
  offeredAt: utcTimestampSchema,
});
export const taskCollaboratorSchema = z.object({
  actorId: resourceIdSchema,
  role: z.enum(["contributor", "reviewer"]),
});
export const taskReviewSchema = z.object({
  requestedBy: resourceIdSchema,
  reviewerId: resourceIdSchema.nullable(),
  requestedAt: utcTimestampSchema,
});

export const taskDetailSchema = taskSummarySchema.extend({
  result: note.nullable(),
  evidenceIds: z.array(resourceIdSchema),
  delegation: taskDelegationSchema.nullable(),
  collaborators: z.array(taskCollaboratorSchema),
  review: taskReviewSchema.nullable(),
});
const taskCursor = z.string().regex(/^[0-3]\.[\da-f-]{36}$/i);
export const taskPageQuerySchema = z.strictObject({
  cursor: taskCursor.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  state: taskStateSchema.optional(),
  group: z.enum(["available", "running", "blocked"]).optional(),
  q: z.string().trim().min(1).max(256).optional(),
  actorId: resourceIdSchema.optional(),
  priority: taskPrioritySchema.optional(),
  capability: capability.optional(),
  available: z.literal("true").optional(),
});
export const taskPageSchema = z.object({ items: z.array(taskSummarySchema), nextCursor: taskCursor.nullable() });
export const taskLeaseHistoryPageSchema = z.object({
  items: z.array(taskLeaseHistoryItemSchema),
  nextCursor: resourceIdSchema.nullable(),
});
export const taskPublicationSchema = z.strictObject({
  revision: z.int().nonnegative(),
  published: z.boolean(),
  priority: taskPrioritySchema.optional(),
  requirements: requirements.optional(),
  desiredCapabilities: desiredCapabilities.optional(),
});
export const createTaskSchema = createKanbanItemSchema.extend({
  boardId: resourceIdSchema,
  listId: resourceIdSchema,
  parentCardId: resourceIdSchema.optional(),
  priority: taskPrioritySchema.optional(),
  requirements: requirements.optional(),
  desiredCapabilities: desiredCapabilities.optional(),
});
export const claimTaskSchema = versionInputSchema.extend({ sessionId: resourceIdSchema });
export const taskLeaseAuthoritySchema = z.strictObject({ leaseId: resourceIdSchema, sessionId: resourceIdSchema });
const taskAuthority = taskLeaseAuthoritySchema.extend({ revision: revisionSchema });
export const renewTaskLeasesSchema = z.strictObject({
  items: z
    .array(taskLeaseAuthoritySchema.extend({ cardId: resourceIdSchema }))
    .min(1)
    .max(50)
    .refine((items) => new Set(items.map(({ cardId }) => cardId)).size === items.length, "Each task must appear once."),
});
export const renewTaskLeasesResultSchema = z.object({
  serverTime: utcTimestampSchema,
  items: z.array(taskLeaseSchema.extend({ cardId: resourceIdSchema })),
});
const evidence = {
  evidenceIds: z.array(resourceIdSchema).max(50).default([]),
  checkpointId: resourceIdSchema.optional(),
};

export const taskCommandSchema = z.discriminatedUnion("action", [
  versionInputSchema.extend({ action: z.literal("assign"), actorId: resourceIdSchema.nullable() }),
  versionInputSchema.extend({ action: z.literal("reopen") }),
  versionInputSchema.extend({ action: z.literal("review"), decision: z.enum(["approve", "return"]), reason }),
  versionInputSchema.extend({ action: z.literal("decline_delegation"), delegationId: resourceIdSchema }),
  versionInputSchema.extend({
    action: z.literal("accept_delegation"),
    delegationId: resourceIdSchema,
    sessionId: resourceIdSchema,
  }),
  taskAuthority.extend({ action: z.literal("delegate"), actorId: resourceIdSchema }),
  taskAuthority.extend({
    action: z.literal("set_collaborator"),
    actorId: resourceIdSchema,
    role: taskCollaboratorSchema.shape.role.nullable(),
  }),
  taskAuthority.extend({ action: z.literal("contribute"), progress: percentage, ...evidence }),
  taskAuthority.extend({
    action: z.literal("request_review"),
    result: note,
    reviewerId: resourceIdSchema.optional(),
    ...evidence,
  }),
  taskAuthority.extend({ action: z.literal("start") }),
  taskAuthority.extend({ action: z.literal("block"), reason }),
  taskAuthority.extend({ action: z.literal("wait"), reason }),
  taskAuthority.extend({ action: z.literal("resume") }),
  taskAuthority.extend({ action: z.literal("release"), reason: reason.optional() }),
  taskAuthority.extend({
    action: z.literal("progress"),
    progress: percentage,
    checkpointId: resourceIdSchema.optional(),
  }),
  taskAuthority.extend({
    action: z.literal("complete"),
    result: note,
    ...evidence,
  }),
  taskAuthority.extend({ action: z.literal("cancel"), reason }),
]);
export type TaskState = z.infer<typeof taskStateSchema>;
export type TaskPriority = z.infer<typeof taskPrioritySchema>;
export type TaskLease = z.infer<typeof taskLeaseSchema>;
export type TaskPageQuery = Partial<Omit<z.output<typeof taskPageQuerySchema>, "available">> & {
  available?: true | "true" | undefined;
};
export type TaskPublication = z.input<typeof taskPublicationSchema>;
export type CreateTask = z.input<typeof createTaskSchema>;
export type ClaimTask = z.infer<typeof claimTaskSchema>;
export type TaskCommand = z.input<typeof taskCommandSchema>;
export type ParsedTaskCommand = z.output<typeof taskCommandSchema>;
export type RenewTaskLeases = z.infer<typeof renewTaskLeasesSchema>;

export type TaskDelegation = z.infer<typeof taskDelegationSchema>;
export type TaskCollaborator = z.infer<typeof taskCollaboratorSchema>;
export type TaskReview = z.infer<typeof taskReviewSchema>;
