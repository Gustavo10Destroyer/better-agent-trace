import { z } from "zod";
import { eventCursorSchema, eventEnvelopeSchema } from "./events.js";

const cursor = z.coerce.number().pipe(eventCursorSchema);
export const coordinationSyncQuerySchema = z.strictObject({
  after: cursor.optional(),
  privateAfter: cursor.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const streamPage = z.object({
  sequence: eventCursorSchema,
  items: z.array(eventEnvelopeSchema),
  nextAfter: eventCursorSchema.nullable(),
});
export const coordinationSyncSchema = z.object({
  public: streamPage,
  private: streamPage,
});
export type CoordinationSyncQuery = Partial<z.output<typeof coordinationSyncQuerySchema>>;
