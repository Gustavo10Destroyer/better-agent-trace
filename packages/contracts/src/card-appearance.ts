import { z } from "zod";
import { resourceIdSchema } from "./common.js";

export const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/i);
export const coverSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("color"), color: colorSchema }),
  z.strictObject({ kind: z.literal("image"), attachmentId: resourceIdSchema }),
]);
export const cardPreviewSchema = z.object({
  startDate: z.iso.date().nullable(),
  dueDate: z.iso.date().nullable(),
  cover: coverSchema.nullable(),
  labels: z.array(z.object({ id: resourceIdSchema, title: z.string(), color: colorSchema })),
  counts: z
    .object({
      comments: z.number().int().nonnegative(),
      attachments: z.number().int().nonnegative(),
      dependencies: z.number().int().nonnegative(),
    })
    .optional(),
  progress: z.object({ completed: z.number().int().nonnegative(), total: z.number().int().nonnegative() }),
});

export type CardCover = z.infer<typeof coverSchema>;
export type CardPreview = z.infer<typeof cardPreviewSchema>;
