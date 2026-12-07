import { z } from "zod";

export * from "./common.js";
export * from "./coordination-sync.js";
export * from "./actors.js";
export * from "./participants.js";
export * from "./workspaces.js";
export * from "./sessions.js";
export * from "./kanban.js";
export * from "./events.js";
export * from "./execution-hosts.js";
export * from "./knowledge.js";
export * from "./templates.js";
export * from "./bulk.js";
export * from "./search.js";
export * from "./description.js";
export * from "./card-details.js";
export * from "./card-appearance.js";

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
    requestId: z.string().min(1),
  }),
});

export const healthSchema = z.object({ status: z.literal("ok") });

export type ApiError = z.infer<typeof apiErrorSchema>;
export type Health = z.infer<typeof healthSchema>;
export * from "./automations.js";
export * from "./card-resources.js";
export * from "./capabilities.js";
export * from "./presence.js";
export * from "./tasks.js";
export * from "./messaging.js";
export * from "./reservations.js";
export * from "./git-coordination.js";
export * from "./coordination-overview.js";
