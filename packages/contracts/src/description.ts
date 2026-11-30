import { z } from "zod";

export const maxDescriptionLength = 160_000;
export const descriptionDocumentSchema = z.strictObject({
  version: z.literal(1),
  document: z.record(z.string(), z.json()),
});
export const descriptionViewSchema = descriptionDocumentSchema.extend({ markdown: z.string() });

export const descriptionInputSchema = z.discriminatedUnion("format", [
  z.strictObject({ format: z.literal("markdown"), markdown: z.string().max(maxDescriptionLength) }),
  z.strictObject({ format: z.literal("tiptap"), version: z.literal(1), document: z.record(z.string(), z.json()) }),
]);

export type DescriptionDocument = z.infer<typeof descriptionDocumentSchema>;
export type DescriptionView = z.infer<typeof descriptionViewSchema>;
export type DescriptionInput = z.infer<typeof descriptionInputSchema>;
