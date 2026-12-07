import {
  acknowledgeMessageSchema,
  apiErrorSchema,
  conversationMemberPageSchema,
  conversationPageSchema,
  conversationQuerySchema,
  conversationSchema,
  createConversationSchema,
  inboxQuerySchema,
  messageAttachmentPageSchema,
  messageAttachmentUploadSchema,
  messageDetailSchema,
  messageHistoryPageSchema,
  messageHistoryQuerySchema,
  messageInboxItemSchema,
  messageInboxPageSchema,
  pageQuerySchema,
  resourceIdSchema,
  sendMessageSchema,
} from "@agent-trace/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Conversations } from "../modules/conversations.js";
import type { Messages } from "../modules/messages.js";
import { DomainError } from "../modules/errors.js";
import { sendAttachment } from "./attachment-routes.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspace = z.object({ workspaceId: resourceIdSchema });
const address = workspace.extend({ conversationId: resourceIdSchema });
const messageId = { messageId: resourceIdSchema };
const key = z.object({ "idempotency-key": resourceIdSchema.optional() });
const root = "/api/v1/workspaces/:workspaceId";
const conversations = `${root}/conversations`;
const conversation = `${conversations}/:conversationId`;
const messages = `${conversation}/messages`;
const message = `${messages}/:messageId`;
const attachments = `${message}/attachments`;
const inbox = `${root}/inbox`;

async function noStore(_request: FastifyRequest, reply: FastifyReply) {
  reply.header("Cache-Control", "no-store");
}

export function registerMessagingRoutes(
  app: LocalApp,
  channels: Conversations,
  delivery: Messages,
  { auth }: LocalAccess,
) {
  app.get(
    conversations,
    {
      onRequest: noStore,
      schema: {
        params: workspace,
        querystring: conversationQuerySchema,
        response: { 200: conversationPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => channels.list(auth(req), req.params.workspaceId, req.query),
  );
  app.post(
    conversations,
    {
      onRequest: noStore,
      schema: {
        params: workspace,
        headers: key,
        body: createConversationSchema,
        response: { 201: conversationSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(channels.create(auth(req), req.params.workspaceId, req.body, req.headers["idempotency-key"])),
  );
  app.get(
    conversation,
    {
      onRequest: noStore,
      schema: { params: address, response: { 200: conversationSchema, default: apiErrorSchema } },
    },
    async (req) => channels.get(auth(req), req.params),
  );
  app.get(
    `${conversation}/members`,
    {
      onRequest: noStore,
      schema: {
        params: address,
        querystring: pageQuerySchema,
        response: { 200: conversationMemberPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => channels.members(auth(req), req.params, req.query),
  );
  for (const action of ["join", "leave"] as const) {
    app.post(
      `${conversation}/${action}`,
      {
        onRequest: noStore,
        schema: { params: address, response: { 200: conversationSchema, default: apiErrorSchema } },
      },
      async (req) => channels.setJoined(auth(req, false), req.params, action === "join"),
    );
  }
  app.get(
    messages,
    {
      onRequest: noStore,
      schema: {
        params: address,
        querystring: messageHistoryQuerySchema,
        response: { 200: messageHistoryPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => delivery.history(auth(req), req.params, req.query),
  );
  app.post(
    messages,
    {
      onRequest: noStore,
      schema: {
        params: address,
        headers: key,
        body: sendMessageSchema,
        response: { 201: messageDetailSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) =>
      reply.code(201).send(delivery.send(auth(req), req.params, req.body, req.headers["idempotency-key"])),
  );
  app.get(
    message,
    {
      onRequest: noStore,
      schema: { params: address.extend(messageId), response: { 200: messageDetailSchema, default: apiErrorSchema } },
    },
    async (req) => delivery.get(auth(req), req.params, req.params.messageId),
  );
  app.get(
    attachments,
    {
      onRequest: noStore,
      schema: {
        params: address.extend(messageId),
        querystring: pageQuerySchema,
        response: { 200: messageAttachmentPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => delivery.attachments(auth(req), req.params, req.params.messageId, req.query),
  );
  app.post(
    attachments,
    {
      onRequest: noStore,
      schema: {
        params: address.extend(messageId),
        headers: key,
        consumes: ["multipart/form-data"],
        response: { 201: messageAttachmentUploadSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const actor = auth(req);
      delivery.requireAttachmentAuthor(actor, req.params, req.params.messageId);
      const part = await req.file();
      if (!part || part.fieldname !== "file")
        throw new DomainError(400, "ATTACHMENT_REQUIRED", "Send one file in the file field.");
      const result = await delivery.upload(
        actor,
        req.params,
        req.params.messageId,
        part.filename,
        part.file,
        req.headers["idempotency-key"],
      );
      return reply.code(201).send(result);
    },
  );
  app.get(
    `${attachments}/:attachmentId`,
    {
      onRequest: noStore,
      schema: {
        params: address.extend({ ...messageId, attachmentId: resourceIdSchema }),
        produces: ["application/octet-stream"],
      },
    },
    async (req, reply) =>
      sendAttachment(
        reply,
        await delivery.download(
          auth(req),
          req.params,
          req.params.messageId,
          req.params.attachmentId,
          req.headers.range,
        ),
      ),
  );
  app.get(
    inbox,
    {
      onRequest: noStore,
      schema: {
        params: workspace,
        querystring: inboxQuerySchema,
        response: { 200: messageInboxPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => delivery.inbox(auth(req), req.params.workspaceId, req.query),
  );
  app.post(
    `${inbox}/:messageId/acknowledge`,
    {
      onRequest: noStore,
      schema: {
        params: workspace.extend(messageId),
        body: acknowledgeMessageSchema,
        response: { 200: messageInboxItemSchema, default: apiErrorSchema },
      },
    },
    async (req) => delivery.acknowledge(auth(req, false), req.params.workspaceId, req.params.messageId, req.body),
  );
}
