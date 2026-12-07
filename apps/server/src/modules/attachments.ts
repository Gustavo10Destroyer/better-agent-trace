import { attachmentUploadSchema } from "@agent-trace/contracts";
import type { Actor, CardAddress } from "@agent-trace/contracts";
import type { AgentTraceDb } from "../infra/database.js";
import { cardAttachments } from "../infra/schema.js";
import type { AttachmentContents, AttachmentFiles } from "./attachment-files.js";
import { requireAttachment } from "./card-details.js";
import { requireCard, reviseCard } from "./card-scope.js";
import { checkRevision } from "./errors.js";
import { createOnce } from "./idempotency.js";

export class Attachments {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly files: AttachmentFiles,
  ) {}

  upload(
    actor: Actor,
    address: CardAddress,
    revision: number,
    filename: string,
    contents: AttachmentContents,
    key?: string,
  ) {
    requireCard(this.db, address, true);
    return this.files.save(filename, contents, ({ id, name, mime, preview, size, hash }) =>
      this.db.transaction(
        (tx) =>
          createOnce(
            tx,
            {
              actorId: actor.id,
              scope: `attachment:${address.cardId}`,
              key,
              input: { revision, name, mime, size, hash },
            },
            (value) => attachmentUploadSchema.parse(value),
            () => {
              const card = requireCard(tx, address, true);
              checkRevision(card, revision);
              const attachment = tx
                .insert(cardAttachments)
                .values({
                  id,
                  cardId: address.cardId,
                  name,
                  mime,
                  preview,
                  size,
                  hash,
                  createdAt: new Date().toISOString(),
                })
                .returning()
                .get();
              return attachmentUploadSchema.parse({
                card: reviseCard(tx, address, actor.id, revision, "card.attachment_created", id),
                attachment,
              });
            },
          ),
        { behavior: "immediate" },
      ),
    );
  }

  async get(address: CardAddress, id: string, header?: string) {
    requireCard(this.db, address);
    const attachment = requireAttachment(this.db, address.cardId, id, true);
    return { attachment, ...(await this.files.download(attachment.sourceAttachmentId ?? id, attachment.size, header)) };
  }
}
