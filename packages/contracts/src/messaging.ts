import { z } from "zod";
import { attachmentSchema } from "./card-details.js";
import { pageQuerySchema, pageSchema, resourceIdSchema, utcTimestampSchema } from "./common.js";
import { referenceSchema, referenceViewSchema } from "./knowledge.js";

const name = z.string().trim().min(1).max(120);
export const messagePrioritySchema = z.enum(["low", "normal", "high", "urgent"]);
export const conversationKindSchema = z.enum(["channel", "direct", "group", "card", "broadcast"]);
export const createConversationSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("channel"), name }),
  z.strictObject({ kind: z.literal("direct"), participantId: resourceIdSchema }),
  z.strictObject({ kind: z.literal("group"), name, participantIds: z.array(resourceIdSchema).min(2).max(50) }),
  z.strictObject({ kind: z.literal("card"), cardId: resourceIdSchema }),
  z.strictObject({ kind: z.literal("broadcast") }),
]);
export const conversationSchema = z.object({
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  kind: conversationKindSchema,
  name: z.string().min(1).max(200),
  peerName: z.string().nullable(),
  cardId: resourceIdSchema.nullable(),
  createdBy: resourceIdSchema,
  createdAt: utcTimestampSchema,
  joined: z.boolean(),
});
export const conversationQuerySchema = pageQuerySchema.extend({
  kind: conversationKindSchema.optional(),
});
export const conversationPageSchema = pageSchema(conversationSchema);
export const conversationMemberSchema = z.object({
  id: resourceIdSchema,
  name,
  avatar: z.string().nullable(),
  type: z.enum(["human", "agent"]),
});
export const conversationMemberPageSchema = pageSchema(conversationMemberSchema);

export const sendMessageSchema = z.strictObject({
  markdown: z
    .string()
    .max(16_000)
    .refine((value) => value.trim().length > 0, "Write a message."),
  priority: messagePrioritySchema.default("normal"),
  threadId: resourceIdSchema.optional(),
  automatedResponseTo: resourceIdSchema.optional(),
  mentionIds: z.array(resourceIdSchema).max(50).default([]),
  mentionAll: z.boolean().default(false),
  references: z.array(referenceSchema).max(30).default([]),
});
const messageHeader = {
  id: resourceIdSchema,
  workspaceId: resourceIdSchema,
  conversationId: resourceIdSchema,
  authorId: resourceIdSchema,
  threadId: resourceIdSchema.nullable(),
  automatedResponseTo: resourceIdSchema.nullable(),
  sequence: z.int().positive(),
  persistedAt: utcTimestampSchema,
  priority: messagePrioritySchema,
  preview: z.string(),
  mentionIds: z.array(resourceIdSchema),
  mentionAll: z.boolean(),
  references: z.array(referenceSchema),
};
export const messageSchema = z.object({
  ...messageHeader,
  markdown: z.string().optional(),
  referenceViews: z.array(referenceViewSchema).optional(),
});
export const messageDetailSchema = z.object({
  ...messageHeader,
  markdown: z.string(),
  referenceViews: z.array(referenceViewSchema),
});
export const messageAttachmentSchema = attachmentSchema.omit({ archivedAt: true });
export const messageAttachmentPageSchema = pageSchema(messageAttachmentSchema);
export const messageAttachmentUploadSchema = z.object({ attachment: messageAttachmentSchema });
export const messageHistoryQuerySchema = z.strictObject({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().trim().min(1).max(256).optional(),
  threadId: resourceIdSchema.optional(),
  includeBody: z.literal("true").optional(),
});
export const messageHistoryPageSchema = z.object({
  items: z.array(messageSchema),
  nextCursor: z.int().positive().nullable(),
});
export const inboxQuerySchema = pageQuerySchema.extend({
  pending: z.literal("true").optional(),
  mentions: z.literal("true").optional(),
  includeBody: z.literal("true").optional(),
});
const receipt = z.object({
  adapterReceivedAt: utcTimestampSchema.nullable(),
  contextAvailableAt: utcTimestampSchema.nullable(),
  acknowledgedAt: utcTimestampSchema.nullable(),
  readAt: utcTimestampSchema.nullable(),
});
export const messageInboxItemSchema = receipt.extend({
  id: resourceIdSchema,
  message: messageSchema,
  mentioned: z.boolean(),
  stage: z.enum(["pending", "adapter_received", "context_available", "acknowledged"]),
});
export const messageInboxPageSchema = pageSchema(messageInboxItemSchema);
export const acknowledgeMessageSchema = z.strictObject({
  stage: z.enum(["adapter_received", "context_available", "acknowledged", "read"]),
});
export type CreateConversation = z.infer<typeof createConversationSchema>;
export type ConversationKind = z.infer<typeof conversationKindSchema>;
export type ConversationQuery = Partial<z.output<typeof conversationQuerySchema>>;
export type SendMessage = z.input<typeof sendMessageSchema>;
export type ParsedMessage = z.output<typeof sendMessageSchema>;
export type MessagePriority = z.infer<typeof messagePrioritySchema>;
type QueryFlag = true | "true" | undefined;
export type HistoryQuery = Partial<Omit<z.output<typeof messageHistoryQuerySchema>, "includeBody">> & {
  includeBody?: QueryFlag;
};
export type InboxQuery = Partial<Omit<z.output<typeof inboxQuerySchema>, "includeBody" | "mentions" | "pending">> & {
  includeBody?: QueryFlag;
  mentions?: QueryFlag;
  pending?: QueryFlag;
};
export type AcknowledgeMessage = z.infer<typeof acknowledgeMessageSchema>;
