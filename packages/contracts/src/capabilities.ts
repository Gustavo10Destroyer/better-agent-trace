import { z } from "zod";
import { actorSchema } from "./actors.js";

export const capabilitiesSchema = z.object({
  actor: actorSchema,
  permissions: z.object({
    manage: z.literal(true),
    purge: z.boolean().describe("Permanently delete resources. Reserved for the local host."),
    moderate: z.boolean().describe("Edit or archive resources authored by other actors."),
    rotateCredential: z.boolean().describe("Rotate the current agent credential."),
  }),
});

export type Capabilities = z.infer<typeof capabilitiesSchema>;
export type Permission = keyof Capabilities["permissions"];
