import { apiErrorSchema, attachmentUploadSchema, resourceIdSchema } from "@agent-trace/contracts";
import { z } from "zod";
import type { FastifyReply } from "fastify";
import type { AttachmentFiles, StoredAttachment } from "../modules/attachment-files.js";
import type { Attachments } from "../modules/attachments.js";
import { DomainError } from "../modules/errors.js";
import { cardAddressSchema, cardRoot, idempotencyHeaders } from "./card-detail-routes.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

export function registerAttachmentRoutes(app: LocalApp, attachments: Attachments, { auth }: LocalAccess) {
  const root = `${cardRoot}/attachments`;
  app.post(
    root,
    {
      schema: {
        params: cardAddressSchema,
        headers: idempotencyHeaders,
        querystring: z.object({ revision: z.coerce.number().int().positive() }),
        consumes: ["multipart/form-data"],
        response: { 201: attachmentUploadSchema, default: apiErrorSchema },
      },
    },
    async (request, reply) => {
      const actor = auth(request);
      const part = await request.file();
      if (!part || part.fieldname !== "file")
        throw new DomainError(400, "ATTACHMENT_REQUIRED", "Send one file in the file field.");
      const result = await attachments.upload(
        actor,
        request.params,
        request.query.revision,
        part.filename,
        part.file,
        request.headers["idempotency-key"],
      );
      return reply.code(201).send(result);
    },
  );

  app.get(
    `${root}/:attachmentId`,
    {
      schema: {
        params: cardAddressSchema.extend({ attachmentId: resourceIdSchema }),
        querystring: z.object({ inline: z.literal("1").optional() }),
        description: "Download attachment bytes or stream a supported image or video.",
        produces: ["application/octet-stream"],
      },
    },
    async (request, reply) => {
      auth(request);
      const { attachment, range, stream } = await attachments.get(
        request.params,
        request.params.attachmentId,
        request.headers.range,
      );
      const inline = request.query.inline === "1" && attachment.preview !== null;
      return sendAttachment(reply, { attachment, range, stream }, inline);
    },
  );
}

export function sendAttachment(
  reply: FastifyReply,
  {
    attachment,
    range,
    stream,
  }: Awaited<ReturnType<AttachmentFiles["download"]>> & {
    attachment: Pick<StoredAttachment, "name" | "size" | "mime">;
  },
  inline = false,
) {
  const filename = encodeURIComponent(attachment.name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  reply.header("Accept-Ranges", "bytes");
  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Content-Security-Policy", "sandbox; default-src 'none'");
  reply.header("Cache-Control", "private, no-store");
  reply.header(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename="attachment"; filename*=UTF-8''${filename}`,
  );
  if (range === null) return reply.code(416).header("Content-Range", `bytes */${attachment.size}`).send();
  if (range) {
    reply.code(206).header("Content-Range", `bytes ${range.start}-${range.end}/${attachment.size}`);
    reply.header("Content-Length", range.end - range.start + 1);
  } else {
    reply.header("Content-Length", attachment.size);
  }
  return reply.type(inline ? attachment.mime : "application/octet-stream").send(stream());
}
