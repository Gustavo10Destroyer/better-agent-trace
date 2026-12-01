import { z } from "zod";
import { fieldValueSchema } from "./card-details.js";
import { pageQuerySchema, pageSchema, resourceIdSchema, revisionSchema, utcTimestampSchema } from "./common.js";

export const automationTriggerSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("card_created") }),
  z.strictObject({ type: z.literal("card_moved"), listId: resourceIdSchema.optional() }),
  z.strictObject({ type: z.literal("completion_changed"), completed: z.boolean() }),
  z.strictObject({ type: z.literal("field_changed"), fieldId: resourceIdSchema }),
  z.strictObject({ type: z.literal("dates_changed") }),
  z.strictObject({ type: z.literal("due") }),
]);
export const automationConditionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("list"), listId: resourceIdSchema }),
  z.strictObject({ type: z.literal("complete"), completed: z.boolean() }),
  z.strictObject({ type: z.literal("label"), labelId: resourceIdSchema, selected: z.boolean() }),
  z.strictObject({ type: z.literal("field"), fieldId: resourceIdSchema, value: fieldValueSchema.nullable() }),
]);
export const automationActionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("move"), listId: resourceIdSchema }),
  z.strictObject({ type: z.literal("complete"), completed: z.boolean() }),
  z.strictObject({ type: z.literal("label"), labelId: resourceIdSchema, selected: z.boolean() }),
  z.strictObject({ type: z.literal("field"), fieldId: resourceIdSchema, value: fieldValueSchema.nullable() }),
  z.strictObject({ type: z.literal("archive") }),
]);
const title = z.string().trim().min(1).max(200);
export const automationDefinitionSchema = z.strictObject({
  trigger: automationTriggerSchema,
  conditions: z.array(automationConditionSchema).max(8).default([]),
  actions: z.array(automationActionSchema).min(1).max(5),
});
export const newAutomationSchema = z.strictObject({
  title,
  definition: automationDefinitionSchema,
  enabled: z.boolean().default(true),
});
export const editAutomationSchema = newAutomationSchema.extend({ revision: revisionSchema });
export const automationSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  boardId: resourceIdSchema,
  actorId: resourceIdSchema,
  title,
  definition: automationDefinitionSchema,
  enabled: z.boolean(),
  createdAt: utcTimestampSchema,
  updatedAt: utcTimestampSchema,
  archivedAt: utcTimestampSchema.nullable(),
  revision: revisionSchema,
});
export const automationQuerySchema = pageQuerySchema.extend({
  status: z.enum(["active", "archived"]).default("active"),
});
export const automationPageSchema = pageSchema(automationSchema);
export const automationRunSchema = z.object({
  id: resourceIdSchema,
  ruleId: resourceIdSchema,
  ruleTitle: z.string(),
  cardId: resourceIdSchema,
  cardTitle: z.string(),
  source: z.string(),
  status: z.enum(["applied", "skipped", "failed"]),
  reason: z.string().nullable(),
  createdAt: utcTimestampSchema,
});
const runCursor = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const automationRunQuerySchema = z.object({
  ruleId: resourceIdSchema.optional(),
  before: runCursor.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const automationRunPageSchema = z.object({
  items: z.array(automationRunSchema),
  nextCursor: z.number().int().positive().nullable(),
});

export type Automation = z.infer<typeof automationSchema>;
export type AutomationDefinition = z.output<typeof automationDefinitionSchema>;
export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;
export type AutomationCondition = z.infer<typeof automationConditionSchema>;
export type AutomationAction = z.infer<typeof automationActionSchema>;
export type NewAutomation = z.input<typeof newAutomationSchema>;
export type EditAutomation = z.input<typeof editAutomationSchema>;
export type AutomationPageQuery = Partial<z.output<typeof automationQuerySchema>>;
export type AutomationRunQuery = Partial<z.output<typeof automationRunQuerySchema>>;
