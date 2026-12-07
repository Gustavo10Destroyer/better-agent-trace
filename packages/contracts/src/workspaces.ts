import { z } from "zod";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

const name = z.string().trim().min(1).max(120);
const description = z.string().max(32_000);
export const directoryPathSchema = z
  .string()
  .min(1)
  .max(4096)
  .refine((path) => !path.includes("\0"), {
    message: "Directory path must not contain NUL.",
  });

export const workspaceSummarySchema = z.object({
  id: resourceIdSchema,
  name,
  revision: revisionSchema,
  createdAt: utcTimestampSchema,
  updatedAt: utcTimestampSchema,
  archivedAt: utcTimestampSchema.nullable(),
});
export const workspaceSchema = workspaceSummarySchema.extend({ description, canWrite: z.boolean().optional() });
export const workspacePageQuerySchema = pageQuerySchema.extend({
  status: z.enum(["active", "archived", "all"]).default("active"),
});
export const workspacePageSchema = pageSchema(workspaceSummarySchema);
export const createWorkspaceSchema = z.strictObject({ name, description: description.default("") });
export const editWorkspaceSchema = z.strictObject({ name, description, revision: revisionSchema });

export const directoryInputSchema = z.strictObject({ path: directoryPathSchema, hostId: resourceIdSchema.optional() });
export const directoryBindingSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  hostId: resourceIdSchema.optional(),
  path: directoryPathSchema,
  revision: revisionSchema,
  createdAt: utcTimestampSchema,
  updatedAt: utcTimestampSchema,
  archivedAt: utcTimestampSchema.nullable(),
});
export const bindingPageSchema = pageSchema(directoryBindingSchema);
export const resolvedWorkspaceSchema = z.object({
  workspace: workspaceSummarySchema,
  binding: directoryBindingSchema,
  match: z.enum(["exact", "ancestor"]),
});

export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;
export type Workspace = z.infer<typeof workspaceSchema>;
export type DirectoryBinding = z.infer<typeof directoryBindingSchema>;
export type CreateWorkspace = z.input<typeof createWorkspaceSchema>;
export type EditWorkspace = z.input<typeof editWorkspaceSchema>;
export type PageQuery = Partial<z.output<typeof pageQuerySchema>>;
export type WorkspacePageQuery = Partial<z.output<typeof workspacePageQuerySchema>>;
