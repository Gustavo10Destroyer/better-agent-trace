import { z } from "zod";

export const resourceIdSchema = z.uuidv4();
export const utcTimestampSchema = z.iso.datetime();
export const revisionSchema = z.number().int().positive();
export const versionInputSchema = z.strictObject({ revision: revisionSchema });

export const pageQuerySchema = z.object({
  cursor: resourceIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: resourceIdSchema.nullable() });
}
