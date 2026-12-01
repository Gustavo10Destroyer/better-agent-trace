import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

const title = z.string().trim().min(1).max(200);
const body = z.string().trim().min(1).max(32_000);
export const traceKindSchema = z.enum(["hypothesis", "discovery", "conclusion", "decision"]);
export const referenceKindSchema = z.enum(["card", "trace", "artifact"]);
export const referenceSchema = z.strictObject({ kind: referenceKindSchema, id: resourceIdSchema });
export const referenceViewSchema = z.object({
  ...referenceSchema.shape,
  title,
  archived: z.boolean(),
  boardId: resourceIdSchema.optional(),
  boardTitle: title.optional(),
});
const references = z.array(referenceSchema).max(50);
const attribution = {
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  actorId: resourceIdSchema,
  actorName: z.string(),
  sessionId: resourceIdSchema.nullable(),
  createdAt: utcTimestampSchema,
};
const session = { sessionId: resourceIdSchema.optional() };
const traceContent = { kind: traceKindSchema, title, body, references };
export const createTraceSchema = z.strictObject({ ...traceContent, ...session, references: references.default([]) });
export const editTraceSchema = z.strictObject({ ...traceContent, revision: revisionSchema });
export const traceSchema = z.object({
  ...attribution,
  ...traceContent,
  referenceViews: z.array(referenceViewSchema),
  revision: revisionSchema,
  updatedAt: utcTimestampSchema,
  archivedAt: utcTimestampSchema.nullable(),
});
const traceSummary = traceSchema.omit({ body: true, references: true, referenceViews: true });
export const traceRevisionSchema = z.object({
  ...traceContent,
  referenceViews: z.array(referenceViewSchema),
  revision: revisionSchema,
  editorId: resourceIdSchema,
  editorName: z.string(),
  recordedAt: utcTimestampSchema,
  archivedAt: utcTimestampSchema.nullable(),
});
const before = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const page = z.object({ before: before.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) });
const traceFilters = {
  actorId: resourceIdSchema.optional(),
  ...session,
};
export const tracePageQuerySchema = page.extend({
  ...traceFilters,
  kind: traceKindSchema.optional(),
  status: z.enum(["active", "archived", "all"]).default("active"),
  search: z.string().trim().min(1).max(200).optional(),
});
const sequencePage = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.number().int().positive().nullable() });
export const tracePageSchema = sequencePage(traceSummary);
export const traceRevisionQuerySchema = page;
export const traceRevisionPageSchema = sequencePage(traceRevisionSchema);

const checkpointContent = {
  objective: title,
  currentStatus: body,
  nextSteps: z.string().trim().max(32_000),
  blockers: z.string().trim().max(32_000),
  references,
};
export const createCheckpointSchema = z.strictObject({
  ...checkpointContent,
  ...session,
  references: references.default([]),
  nextSteps: checkpointContent.nextSteps.default(""),
  blockers: checkpointContent.blockers.default(""),
});
export const checkpointSchema = z.object({
  ...attribution,
  ...checkpointContent,
  referenceViews: z.array(referenceViewSchema),
  version: z.literal(1),
});
export const checkpointSummarySchema = checkpointSchema.omit({
  currentStatus: true,
  nextSteps: true,
  blockers: true,
  references: true,
  referenceViews: true,
});
export const checkpointFilterSchema = z.object(traceFilters);
export const checkpointPageQuerySchema = page.extend(traceFilters);
export const checkpointPageSchema = sequencePage(checkpointSummarySchema);

const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/);
const jsonMetadata = z.record(z.string(), z.json()).refine((value) => JSON.stringify(value).length <= 32_000, {
  message: "Metadata exceeds 32000 characters.",
});
const artifactFields = {
  namespace: identifier,
  type: identifier,
  externalId: z.string().min(1).max(500),
  title,
  metadataVersion: revisionSchema,
  metadata: jsonMetadata,
};
export const createArtifactSchema = z.strictObject({
  ...artifactFields,
  metadataVersion: revisionSchema.default(1),
  metadata: jsonMetadata.default({}),
});
export const artifactSchema = z.object({
  ...artifactFields,
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  actorId: resourceIdSchema,
  createdAt: utcTimestampSchema,
});
export const artifactSummarySchema = artifactSchema.omit({ metadata: true });
export const artifactPageQuerySchema = pageQuerySchema.extend({
  namespace: identifier.optional(),
  type: identifier.optional(),
});
export const artifactPageSchema = pageSchema(artifactSummarySchema);
export const referencePageQuerySchema = pageQuerySchema.extend({
  kind: referenceKindSchema,
  search: z.string().trim().min(1).max(200).optional(),
});
export const referencePageSchema = pageSchema(referenceViewSchema);

export type TraceKind = z.infer<typeof traceKindSchema>;
export type Reference = z.infer<typeof referenceSchema>;
export type ReferenceKind = z.infer<typeof referenceKindSchema>;
export type ReferenceView = z.infer<typeof referenceViewSchema>;
export type Trace = z.infer<typeof traceSchema>;
export type TracePageQuery = Partial<z.output<typeof tracePageQuerySchema>>;
export type CreateTrace = z.input<typeof createTraceSchema>;
export type EditTrace = z.input<typeof editTraceSchema>;
export type Checkpoint = z.infer<typeof checkpointSchema>;
export type CheckpointPageQuery = Partial<z.output<typeof checkpointPageQuerySchema>>;
export type CreateCheckpoint = z.input<typeof createCheckpointSchema>;
export type CreateArtifact = z.input<typeof createArtifactSchema>;
export type ArtifactPageQuery = Partial<z.output<typeof artifactPageQuerySchema>>;
export type ReferencePageQuery = Pick<z.output<typeof referencePageQuerySchema>, "kind"> &
  Partial<z.output<typeof referencePageQuerySchema>>;
