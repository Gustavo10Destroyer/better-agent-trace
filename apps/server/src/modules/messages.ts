import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, getTableColumns, gt, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { DescriptionError, descriptionMarkdown, descriptionText, publishDescription } from "@agent-trace/editor";
import { messageAttachmentUploadSchema, resourceIdSchema } from "@agent-trace/contracts";
import type {
  Actor,
  AcknowledgeMessage,
  HistoryQuery,
  InboxQuery,
  PageQuery,
  ParsedMessage,
  ReferenceView,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import type { messagingPolicy } from "../infra/local-config.js";
import { conversationMembers, conversations, messageAttachments, messageInbox, messages } from "../infra/schema.js";
import type { AttachmentContents, AttachmentFiles } from "./attachment-files.js";
import { conversationMembersQuery, requireConversation, requireMessagingEditor } from "./conversations.js";
import type { ConversationAddress } from "./conversations.js";
import { DomainError } from "./errors.js";
import { appendPrivateEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import { resolveReferences } from "./knowledge-references.js";
import { cursorPage } from "./pages.js";
import type { WorkspacePresence } from "./presence.js";
import { requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

type Store = AgentTraceDb | DbTransaction;
type MessageRow = typeof messages.$inferSelect;
type InboxRow = typeof messageInbox.$inferSelect;
const { body, automationDepth: depthColumn, ...header } = getTableColumns(messages);
void depthColumn;

type CompactRow = Omit<MessageRow, "body" | "automationDepth"> & { body: MessageRow["body"] | null };

function messageView(row: CompactRow, views?: Map<string, ReferenceView>) {
  const { body, ...summary } = row;
  return {
    ...summary,
    ...(body ? { markdown: descriptionMarkdown(body) } : {}),
    ...(views ? { referenceViews: summary.references.map(({ id }) => views.get(id)!) } : {}),
  };
}

function messageDetail(tx: DbTransaction, { body, automationDepth: _depth, ...summary }: MessageRow) {
  void _depth;
  return {
    ...summary,
    markdown: descriptionMarkdown(body),
    referenceViews: resolveReferences(tx, summary.workspaceId, summary.references),
  };
}

function referenceViews(tx: DbTransaction, workspaceId: string, messages: CompactRow[]) {
  const references = new Map(messages.flatMap((message) => message.references.map((ref) => [ref.id, ref] as const)));
  return new Map(resolveReferences(tx, workspaceId, [...references.values()]).map((view) => [view.id, view]));
}

function messageScope(address: ConversationAddress) {
  return and(eq(messages.workspaceId, address.workspaceId), eq(messages.conversationId, address.conversationId));
}

function requireMessage(db: Store, address: ConversationAddress, id: string) {
  const message = db
    .select()
    .from(messages)
    .where(and(messageScope(address), eq(messages.id, id)))
    .get();
  if (!message) throw new DomainError(404, "MESSAGE_NOT_FOUND", "Message not found in this conversation.");
  return message;
}

function requireMessageAuthor(db: Store, actor: Actor, address: ConversationAddress, id: string) {
  const conversation = requireConversation(db, actor, address);
  if (requireMessage(db, address, id).authorId !== actor.id) {
    throw new DomainError(403, "MESSAGE_ATTACHMENT_FORBIDDEN", "Only the message author can attach files.");
  }
  return conversation;
}

function canonicalMarkdown(markdown: string) {
  try {
    return publishDescription({ format: "markdown", markdown });
  } catch (error) {
    if (error instanceof DescriptionError) throw new DomainError(422, "MESSAGE_MARKDOWN_UNSUPPORTED", error.message);
    throw error;
  }
}

const priority = sql<number>`CASE ${messages.priority}
  WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END`;

function inboxScope(workspaceId: string, actorId: string) {
  return and(
    eq(messages.workspaceId, workspaceId),
    eq(messageInbox.actorId, actorId),
    sql`(EXISTS (SELECT 1 FROM ${conversations} WHERE
      ${conversations.id} = ${messages.conversationId} AND ${conversations.kind} = 'broadcast')
      OR EXISTS (SELECT 1 FROM ${conversationMembers} WHERE
        ${conversationMembers.conversationId} = ${messages.conversationId}
        AND ${conversationMembers.actorId} = ${actorId} AND ${conversationMembers.leftAt} IS NULL))`,
  );
}

export function inboxCounts(tx: DbTransaction, actor: Actor, workspaceId: string) {
  return tx
    .select({
      pending: count(),
      mentions: sql<number>`COALESCE(SUM(CASE WHEN ${messageInbox.mentioned} THEN 1 ELSE 0 END), 0)`,
    })
    .from(messageInbox)
    .innerJoin(messages, eq(messageInbox.messageId, messages.id))
    .where(
      and(
        inboxScope(workspaceId, actor.id),
        isNull(actor.type === "human" ? messageInbox.readAt : messageInbox.acknowledgedAt),
      ),
    )
    .get()!;
}

function inboxRows(db: Store, includeBody: boolean) {
  return db
    .select({
      inbox: messageInbox,
      message: { ...header, body: includeBody ? body : sql<null>`NULL` },
      priority,
    })
    .from(messageInbox)
    .innerJoin(messages, eq(messageInbox.messageId, messages.id));
}

function inboxView(row: ReturnType<ReturnType<typeof inboxRows>["all"]>[number], views?: Map<string, ReferenceView>) {
  const { actorId: _recipient, messageId: id, ...metadata } = row.inbox;
  void _recipient;
  const stage = metadata.acknowledgedAt
    ? ("acknowledged" as const)
    : metadata.contextAvailableAt
      ? ("context_available" as const)
      : metadata.adapterReceivedAt
        ? ("adapter_received" as const)
        : ("pending" as const);
  return { id, message: messageView(row.message, views), ...metadata, stage };
}

function notifyInbox(
  tx: DbTransaction,
  workspaceId: string,
  notices: Iterable<{
    recipientId: string;
    senderId: string;
    mentioned?: boolean;
    direct?: boolean;
    priority?: ParsedMessage["priority"];
    automationDepth?: number;
    attachment?: boolean;
  }>,
  at: string,
) {
  for (const { recipientId, senderId, mentioned, direct, priority, automationDepth, attachment } of notices) {
    appendPrivateEvent(tx, {
      workspaceId,
      recipientId,
      actorId: senderId,
      sessionId: null,
      entityId: recipientId,
      type: "inbox.changed",
      occurredAt: at,
      payload: {
        ...(mentioned ? { mentioned: true } : {}),
        ...(direct ? { direct: true } : {}),
        ...(priority ? { priority } : {}),
        ...(automationDepth ? { automationDepth } : {}),
        ...(attachment ? { attachment: true } : {}),
      },
    });
  }
}

const receiptColumn = {
  adapter_received: "adapterReceivedAt",
  context_available: "contextAvailableAt",
  acknowledged: "acknowledgedAt",
  read: "readAt",
} as const;

type MessagingPolicy = ReturnType<typeof messagingPolicy>;

export class Messages {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly policy: MessagingPolicy,
    private readonly files: AttachmentFiles,
    private readonly presence: WorkspacePresence,
  ) {}

  send(actor: Actor, address: ConversationAddress, input: ParsedMessage, key?: string) {
    const content = canonicalMarkdown(input.markdown);
    return this.db.transaction(
      (tx) => {
        requireMessagingEditor(tx, actor, address.workspaceId);
        const conversation = requireConversation(tx, actor, address);
        const broadcast = conversation.kind === "broadcast";
        const id = createOnce(
          tx,
          { actorId: actor.id, scope: `messages:${address.conversationId}`, key, input },
          resourceIdSchema.parse,
          () => {
            const now = new Date();
            const at = now.toISOString();
            const rateScope = and(
              eq(messages.workspaceId, address.workspaceId),
              eq(messages.authorId, actor.id),
              gt(messages.persistedAt, new Date(now.getTime() - 60_000).toISOString()),
            );
            const sent = tx.select({ total: count() }).from(messages).where(rateScope).get()!.total;
            if (sent >= this.policy.messagesPerMinute) {
              throw new DomainError(429, "MESSAGE_RATE_LIMIT", "Wait before sending another message.", 60);
            }
            if (input.mentionAll) {
              const collective = tx
                .select({ total: count() })
                .from(messages)
                .where(and(rateScope, eq(messages.mentionAll, true)))
                .get()!.total;
              if (collective >= this.policy.collectiveMentionsPerMinute) {
                throw new DomainError(
                  429,
                  "COLLECTIVE_MENTION_RATE_LIMIT",
                  "Wait before mentioning the whole conversation again.",
                  60,
                );
              }
            }
            if (broadcast) {
              const broadcasts = tx
                .select({ total: count() })
                .from(messages)
                .where(and(rateScope, eq(messages.conversationId, address.conversationId)))
                .get()!.total;
              if (broadcasts >= this.policy.broadcastsPerMinute) {
                throw new DomainError(429, "BROADCAST_RATE_LIMIT", "Wait before sending another broadcast.", 60);
              }
            }
            const requestedParent = input.threadId ? requireMessage(tx, address, input.threadId) : undefined;
            const cause = input.automatedResponseTo
              ? this.#automatedReplyCause(tx, actor, address, input.automatedResponseTo, now)
              : undefined;
            const parent = cause ?? requestedParent;
            const threadId = parent?.threadId ?? parent?.id;
            if (requestedParent && (requestedParent.threadId ?? requestedParent.id) !== threadId) {
              throw new DomainError(
                422,
                "MESSAGE_CAUSE_THREAD",
                "The automated response must stay in the same thread.",
              );
            }
            const members = conversationMembersQuery(tx, address, broadcast).all();
            const audience = new Set(members.map(({ id }) => id));
            const mentions = new Set(input.mentionIds);
            if ([...mentions].some((id) => !audience.has(id))) {
              throw new DomainError(
                404,
                "MENTION_NOT_FOUND",
                "A mentioned participant is unavailable in this conversation.",
              );
            }
            const connected = this.presence.connectedAgentIds(address.workspaceId);
            const offline = members.filter(({ id, type }) => type === "agent" && id !== actor.id && !connected.has(id));
            const privateConversation = conversation.kind === "direct" || conversation.kind === "group";
            if (offline.some(({ id }) => privateConversation || mentions.has(id) || id === parent?.authorId)) {
              throw new DomainError(409, "MESSAGE_AGENT_OFFLINE", "A recipient agent is offline.");
            }
            const recipients = members.filter(
              ({ id, type }) => id !== actor.id && (type !== "agent" || connected.has(id)),
            );
            if (!recipients.length && (broadcast || (input.mentionAll && offline.length))) {
              throw new DomainError(409, "MESSAGE_AGENT_OFFLINE", "No recipient agent is connected.");
            }
            resolveReferences(tx, address.workspaceId, input.references);
            const sequence =
              (tx
                .select({ sequence: messages.sequence })
                .from(messages)
                .where(messageScope(address))
                .orderBy(desc(messages.sequence))
                .get()?.sequence ?? 0) + 1;
            const id = randomUUID();
            tx.insert(messages)
              .values({
                ...address,
                id,
                authorId: actor.id,
                threadId,
                automatedResponseTo: cause?.id,
                automationDepth: cause ? cause.automationDepth + 1 : 0,
                sequence,
                persistedAt: at,
                priority: input.priority,
                body: content,
                preview: descriptionText(content).slice(0, 240),
                mentionIds: [...mentions],
                mentionAll: input.mentionAll,
                references: input.references,
              })
              .run();
            if (recipients.length) {
              for (let start = 0; start < recipients.length; start += 400) {
                tx.insert(messageInbox)
                  .values(
                    recipients.slice(start, start + 400).map(({ id: actorId }) => ({
                      messageId: id,
                      actorId,
                      mentioned: broadcast || input.mentionAll || mentions.has(actorId),
                    })),
                  )
                  .run();
              }
              notifyInbox(
                tx,
                address.workspaceId,
                recipients.map(({ id }) => ({
                  recipientId: id,
                  senderId: actor.id,
                  mentioned: broadcast || input.mentionAll || mentions.has(id),
                  direct: privateConversation,
                  priority: input.priority,
                  automationDepth: cause ? cause.automationDepth + 1 : 0,
                })),
                at,
              );
            }
            return id;
          },
        );
        return messageDetail(tx, requireMessage(tx, address, id));
      },
      { behavior: "immediate" },
    );
  }

  #automatedReplyCause(tx: DbTransaction, actor: Actor, address: ConversationAddress, causeId: string, now: Date) {
    if (actor.type !== "agent") {
      throw new DomainError(403, "AUTOMATED_REPLY_FORBIDDEN", "Only agents can declare automated replies.");
    }
    const cause = requireMessage(tx, address, causeId);
    if (cause.automationDepth >= this.policy.automatedReplyDepth) {
      throw new DomainError(409, "AUTOMATED_REPLY_DEPTH", "This automated reply would exceed the configured depth.");
    }
    if (cause.authorId === actor.id) {
      throw new DomainError(409, "AUTOMATED_REPLY_SELF", "An automated reply requires another participant's message.");
    }
    const sent = tx
      .select({ causeId: messages.automatedResponseTo, at: messages.persistedAt })
      .from(messages)
      .where(
        and(
          eq(messages.authorId, actor.id),
          eq(messages.workspaceId, address.workspaceId),
          or(
            eq(messages.automatedResponseTo, causeId),
            and(
              isNotNull(messages.automatedResponseTo),
              gt(messages.persistedAt, new Date(now.getTime() - this.policy.automatedReplyCooldownMs).toISOString()),
            ),
          ),
        ),
      )
      .orderBy(desc(sql`${messages.automatedResponseTo} = ${causeId}`), desc(messages.persistedAt))
      .get();
    if (sent?.causeId === causeId) {
      throw new DomainError(409, "AUTOMATED_REPLY_DUPLICATE", "This agent has already replied automatically.");
    }
    if (sent) {
      const seconds = Math.max(
        1,
        Math.ceil((Date.parse(sent.at) + this.policy.automatedReplyCooldownMs - now.getTime()) / 1000),
      );
      throw new DomainError(429, "AUTOMATED_REPLY_COOLDOWN", "Wait before sending another automated reply.", seconds);
    }
    return cause;
  }

  get(actor: Actor, address: ConversationAddress, id: string) {
    return this.db.transaction((tx) => {
      requireConversation(tx, actor, address);
      return messageDetail(tx, requireMessage(tx, address, id));
    });
  }

  attachments(actor: Actor, address: ConversationAddress, id: string, { cursor, limit = 50 }: PageQuery) {
    return this.db.transaction((tx) => {
      requireConversation(tx, actor, address);
      requireMessage(tx, address, id);
      return cursorPage(
        tx
          .select()
          .from(messageAttachments)
          .where(and(eq(messageAttachments.messageId, id), cursor ? gt(messageAttachments.id, cursor) : undefined))
          .orderBy(asc(messageAttachments.id))
          .limit(limit + 1)
          .all(),
        limit,
      );
    });
  }

  requireAttachmentAuthor(actor: Actor, address: ConversationAddress, id: string) {
    requireMessageAuthor(this.db, actor, address, id);
  }

  upload(
    actor: Actor,
    address: ConversationAddress,
    id: string,
    filename: string,
    contents: AttachmentContents,
    key?: string,
  ) {
    return this.files.save(filename, contents, ({ id: attachmentId, ...metadata }) =>
      this.db.transaction(
        (tx) => {
          requireMessagingEditor(tx, actor, address.workspaceId);
          const convo = requireMessageAuthor(tx, actor, address, id);
          return createOnce(
            tx,
            { actorId: actor.id, scope: `message-attachment:${id}`, key, input: metadata },
            messageAttachmentUploadSchema.parse,
            () => {
              const existing = tx
                .select({ total: count() })
                .from(messageAttachments)
                .where(eq(messageAttachments.messageId, id))
                .get()!.total;
              if (existing >= 30)
                throw new DomainError(409, "MESSAGE_ATTACHMENT_LIMIT", "This message already has 30 attachments.");
              const at = new Date().toISOString();
              const attachment = tx
                .insert(messageAttachments)
                .values({ id: attachmentId, messageId: id, ...metadata, createdAt: at })
                .returning()
                .get();
              const members = conversationMembersQuery(tx, address, convo.kind === "broadcast").all();
              const inbox = new Set(
                tx
                  .select({ actorId: messageInbox.actorId })
                  .from(messageInbox)
                  .where(eq(messageInbox.messageId, id))
                  .all()
                  .map(({ actorId }) => actorId),
              );
              notifyInbox(
                tx,
                address.workspaceId,
                members
                  .map(({ id }) => id)
                  .filter((id) => inbox.has(id))
                  .map((recipientId) => ({
                    recipientId,
                    senderId: actor.id,
                    direct: convo.kind === "direct" || convo.kind === "group",
                    attachment: true,
                  })),
                at,
              );
              return { attachment };
            },
          );
        },
        { behavior: "immediate" },
      ),
    );
  }

  async download(actor: Actor, address: ConversationAddress, id: string, attachmentId: string, header?: string) {
    const attachment = this.db.transaction((tx) => {
      requireConversation(tx, actor, address);
      requireMessage(tx, address, id);
      const row = tx
        .select()
        .from(messageAttachments)
        .where(and(eq(messageAttachments.messageId, id), eq(messageAttachments.id, attachmentId)))
        .get();
      if (!row) throw new DomainError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found in this message.");
      return row;
    });
    return { attachment, ...(await this.files.download(attachment.id, attachment.size, header)) };
  }

  history(actor: Actor, address: ConversationAddress, query: HistoryQuery) {
    return this.db.transaction((tx) => {
      requireConversation(tx, actor, address);
      const { before, limit = 25, q, includeBody } = query;
      const requestedParent = query.threadId ? requireMessage(tx, address, query.threadId) : undefined;
      const rootId = requestedParent?.threadId ?? requestedParent?.id;
      const items = tx
        .select({ ...header, body: includeBody ? body : sql<null>`NULL` })
        .from(messages)
        .where(
          and(
            messageScope(address),
            before === undefined ? undefined : lt(messages.sequence, before),
            rootId
              ? or(eq(messages.threadId, rootId), eq(messages.id, rootId))
              : q
                ? undefined
                : isNull(messages.threadId),
            q ? sql`instr(fold_text(description_text(${body})), fold_text(${q})) > 0` : undefined,
          ),
        )
        .orderBy(desc(messages.sequence))
        .limit(limit + 1)
        .all();
      const views = includeBody ? referenceViews(tx, address.workspaceId, items) : undefined;
      return {
        items: items.slice(0, limit).map((row) => messageView(row, views)),
        nextCursor: items.length > limit ? items[limit - 1]!.sequence : null,
      };
    });
  }

  inbox(actor: Actor, workspaceId: string, query: InboxQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      const { cursor, limit = 50, pending, mentions, includeBody } = query;
      const scope = inboxScope(workspaceId, actor.id);
      const position = cursor
        ? tx
            .select({ id: messages.id, persistedAt: messages.persistedAt, priority })
            .from(messageInbox)
            .innerJoin(messages, eq(messageInbox.messageId, messages.id))
            .where(and(scope, eq(messages.id, cursor)))
            .get()
        : undefined;
      if (cursor && !position) throw new DomainError(400, "INVALID_CURSOR", "The page cursor is invalid.");
      const rows = inboxRows(tx, Boolean(includeBody))
        .where(
          and(
            scope,
            pending ? isNull(actor.type === "human" ? messageInbox.readAt : messageInbox.acknowledgedAt) : undefined,
            mentions ? eq(messageInbox.mentioned, true) : undefined,
            position
              ? or(
                  gt(priority, position.priority),
                  and(
                    eq(priority, position.priority),
                    or(
                      gt(messages.persistedAt, position.persistedAt),
                      and(eq(messages.persistedAt, position.persistedAt), gt(messages.id, position.id)),
                    ),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(asc(priority), asc(messages.persistedAt), asc(messages.id))
        .limit(limit + 1)
        .all();
      const views = includeBody
        ? referenceViews(
            tx,
            workspaceId,
            rows.map(({ message }) => message),
          )
        : undefined;
      return cursorPage(
        rows.map((row) => inboxView(row, views)),
        limit,
      );
    });
  }

  acknowledge(actor: Actor, workspaceId: string, messageId: string, { stage }: AcknowledgeMessage) {
    if ((stage === "read" && actor.type !== "human") || (stage !== "read" && actor.type !== "agent")) {
      throw new DomainError(403, "MESSAGE_RECEIPT_FORBIDDEN", "This receipt type is unavailable for this participant.");
    }
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId);
        const scope = and(inboxScope(workspaceId, actor.id), eq(messages.id, messageId));
        const item = inboxRows(tx, false).where(scope).get();
        if (!item) throw new DomainError(404, "INBOX_ITEM_NOT_FOUND", "Inbox item not found.");
        const column: keyof InboxRow = receiptColumn[stage];
        if (
          item.inbox[column] ||
          (stage === "adapter_received" && item.inbox.contextAvailableAt) ||
          item.inbox.acknowledgedAt
        ) {
          return inboxView(item);
        }
        const at = new Date().toISOString();
        tx.update(messageInbox)
          .set({ [column]: at })
          .where(and(eq(messageInbox.messageId, messageId), eq(messageInbox.actorId, actor.id)))
          .run();
        return inboxView({ ...item, inbox: { ...item.inbox, [column]: at } });
      },
      { behavior: "immediate" },
    );
  }
}
