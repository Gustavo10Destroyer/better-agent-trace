import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, utcTimestampSchema } from "./common.js";

const repositoryKey = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9._-]{0,119}$/);
const pathCase = z.enum(["sensitive", "insensitive"]);
export const createRepositorySchema = z.strictObject({
  key: repositoryKey,
  name: z.string().trim().min(1).max(120),
  pathCase: pathCase.default("sensitive"),
});
export const coordinationRepositorySchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  key: repositoryKey,
  name: z.string().min(1).max(120),
  pathCase,
  createdAt: utcTimestampSchema,
});
export const coordinationRepositoryPageSchema = pageSchema(coordinationRepositorySchema);

const key = z.string().trim().min(1).max(512);
export const reservationResourceSchema = z.union([
  z.strictObject({
    kind: z.enum(["file", "directory", "branch", "module"]),
    repositoryId: resourceIdSchema,
    key: z.string().min(1).max(512),
  }),
  z.strictObject({
    kind: z.enum(["service", "database", "custom"]),
    hostId: resourceIdSchema.optional(),
    key,
  }),
]);
export const reservationModeSchema = z.enum(["shared", "exclusive", "advisory"]);
const resourceBatch = z.array(reservationResourceSchema).min(1).max(50);
export const reservationConflictsQuerySchema = z.strictObject({
  resources: resourceBatch,
  mode: reservationModeSchema,
  sessionId: resourceIdSchema.optional(),
});
export const reserveResourcesSchema = reservationConflictsQuerySchema.extend({
  cardId: resourceIdSchema.optional(),
});
export const reservationEndReasonSchema = z.enum(["released", "administrative", "expired", "session_ended"]);
export const resourceReservationSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  actorId: resourceIdSchema,
  sessionId: resourceIdSchema.nullable(),
  cardId: resourceIdSchema.nullable(),
  mode: reservationModeSchema,
  resources: resourceBatch,
  acquiredAt: utcTimestampSchema,
  expiresAt: utcTimestampSchema,
  endedAt: utcTimestampSchema.nullable(),
  endReason: reservationEndReasonSchema.nullable(),
  detail: z.string().nullable(),
});
export const resourceReservationPageSchema = pageSchema(resourceReservationSchema);
export const resourceLeaseSchema = resourceReservationSchema.pick({ id: true, acquiredAt: true, expiresAt: true });
export const renewReservationBatchSchema = z.strictObject({
  ids: z.array(resourceIdSchema).min(1).max(50),
});
export const renewReservationBatchResultSchema = z.object({
  items: z.array(resourceLeaseSchema),
  serverTime: utcTimestampSchema,
});
export const resourceReservationQuerySchema = pageQuerySchema.extend({
  state: z.enum(["active", "history"]).default("active"),
  actorId: resourceIdSchema.optional(),
  sessionId: resourceIdSchema.optional(),
  conflicts: z.literal("true").optional(),
});
export const releaseReservationSchema = z.strictObject({
  reason: z.string().trim().min(1).max(500).optional(),
});
export const reservationConflictsSchema = z.object({
  resources: resourceBatch,
  conflicts: z.array(
    z.object({
      reservationId: resourceIdSchema,
      actorId: resourceIdSchema,
      mode: reservationModeSchema,
      key: reservationResourceSchema,
      conflictsWith: reservationResourceSchema,
      blocking: z.boolean(),
    }),
  ),
  truncated: z.boolean(),
});

export type CoordinationRepositoryInput = z.input<typeof createRepositorySchema>;
export type ReservationResource = z.infer<typeof reservationResourceSchema>;
export type ReservationMode = z.infer<typeof reservationModeSchema>;
export type ReservationConflictQuery = z.infer<typeof reservationConflictsQuerySchema>;
export type ReserveResources = z.infer<typeof reserveResourcesSchema>;
export type ReservationListQuery = Partial<Omit<z.output<typeof resourceReservationQuerySchema>, "conflicts">> & {
  conflicts?: true | "true" | undefined;
};
export type ReleaseReservation = z.infer<typeof releaseReservationSchema>;
export type ResourceLease = z.infer<typeof resourceLeaseSchema>;

const accessStatus = z.enum(["pending", "approved", "declined"]);
export const requestReservationAccessSchema = z.strictObject({
  reason: z.string().trim().min(1).max(500),
});
export const decideReservationAccessSchema = z.strictObject({
  decision: z.enum(["approved", "declined"]),
  note: z.string().trim().min(1).max(500).optional(),
});
export const reservationAccessSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  reservationId: resourceIdSchema,
  holderId: resourceIdSchema,
  requesterId: resourceIdSchema,
  reason: z.string(),
  state: accessStatus,
  requestedAt: utcTimestampSchema,
  decidedAt: utcTimestampSchema.nullable(),
  note: z.string().nullable(),
});
export const reservationAccessQuerySchema = pageQuerySchema.extend({
  state: accessStatus.optional(),
});
export const reservationAccessPageSchema = pageSchema(reservationAccessSchema);
export type RequestReservationAccess = z.infer<typeof requestReservationAccessSchema>;
export type DecideReservationAccess = z.infer<typeof decideReservationAccessSchema>;
export type ReservationAccessQuery = Partial<z.output<typeof reservationAccessQuerySchema>>;
