import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, getTableColumns, gt, isNull, lt, or, sql } from "drizzle-orm";
import { DescriptionError, descriptionMarkdown, descriptionText, publishDescription } from "@agent-trace/editor";
import { resourceIdSchema } from "@agent-trace/contracts";
import type { Actor, AcknowledgeMessage, HistoryQuery, InboxQuery, ParsedMessage } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { conversationMembers, messageInbox, messages } from "../infra/schema.js";
import { conversationMembersQuery, requireConversation, requireMessagingEditor } from "./conversations.js";
import type { ConversationAddress } from "./conversations.js";
import { DomainError } from "./errors.js";
import { appendPrivateEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import { resolveReferences } from "./knowledge-references.js";
import { cursorPage } from "./pages.js";
import { systemActor } from "./system-actors.js";
import { requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

type Store = AgentTraceDb | DbTransaction;
type MessageRow = typeof messages.$inferSelect;
type InboxRow = typeof messageInbox.$inferSelect;
const { body, ...header } = getTableColumns(messages);

function messageView(row: Omit<MessageRow, "body"> & { body: MessageRow["body"] | null }) {
  const { body, ...summary } = row;
  return { ...summary, ...(body ? { markdown: descriptionMarkdown(body) } : {}) };
}

function messageDetail({ body, ...summary }: MessageRow) {
  return { ...summary, markdown: descriptionMarkdown(body) };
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
    sql`EXISTS (SELECT 1 FROM ${conversationMembers} WHERE
      ${conversationMembers.conversationId} = ${messages.conversationId}
      AND ${conversationMembers.actorId} = ${actorId} AND ${conversationMembers.leftAt} IS NULL)`,
  );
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

function inboxView(row: ReturnType<ReturnType<typeof inboxRows>["all"]>[number]) {
  const { actorId: _recipient, messageId: id, ...metadata } = row.inbox;
  void _recipient;
  const stage = metadata.acknowledgedAt
    ? ("acknowledged" as const)
    : metadata.contextAvailableAt
      ? ("context_available" as const)
      : metadata.adapterReceivedAt
        ? ("adapter_received" as const)
        : ("pending" as const);
  return { id, message: messageView(row.message), ...metadata, stage };
}

function notifyInbox(tx: DbTransaction, workspaceId: string, recipientIds: Iterable<string>, at: string) {
  const service = systemActor(tx, "Coordination", at);
  for (const recipientId of recipientIds) {
    appendPrivateEvent(tx, {
      workspaceId,
      recipientId,
      actorId: service.id,
      sessionId: null,
      entityId: recipientId,
      type: "inbox.changed",
      occurredAt: at,
      payload: {},
    });
  }
}

const receiptColumn = {
  adapter_received: "adapterReceivedAt",
  context_available: "contextAvailableAt",
  acknowledged: "acknowledgedAt",
  read: "readAt",
} as const;

export class Messages {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly policy: { messagesPerMinute: number; collectiveMentionsPerMinute: number },
  ) {}

  send(actor: Actor, address: ConversationAddress, input: ParsedMessage, key?: string) {
    const content = canonicalMarkdown(input.markdown);
    return this.db.transaction(
      (tx) => {
        requireMessagingEditor(tx, actor, address.workspaceId);
        requireConversation(tx, actor, address);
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
            const requestedParent = input.threadId ? requireMessage(tx, address, input.threadId) : undefined;
            const threadId = requestedParent?.threadId ?? requestedParent?.id;
            const members = conversationMembersQuery(tx, address).all();
            const audience = new Set(members.map(({ id }) => id));
            const mentionIds = [...new Set(input.mentionIds)];
            if (mentionIds.some((id) => !audience.has(id))) {
              throw new DomainError(
                404,
                "MENTION_NOT_FOUND",
                "A mentioned participant is unavailable in this conversation.",
              );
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
                sequence,
                persistedAt: at,
                priority: input.priority,
                body: content,
                preview: descriptionText(content).slice(0, 240),
                mentionIds,
                mentionAll: input.mentionAll,
                references: input.references,
              })
              .run();
            const recipients = [...audience].filter((id) => id !== actor.id);
            if (recipients.length) {
              tx.insert(messageInbox)
                .values(
                  recipients.map((actorId) => ({
                    messageId: id,
                    actorId,
                    mentioned: input.mentionAll || mentionIds.includes(actorId),
                  })),
                )
                .run();
              notifyInbox(tx, address.workspaceId, recipients, at);
            }
            return id;
          },
        );
        return messageDetail(requireMessage(tx, address, id));
      },
      { behavior: "immediate" },
    );
  }

  get(actor: Actor, address: ConversationAddress, id: string) {
    return this.db.transaction((tx) => {
      requireConversation(tx, actor, address);
      return messageDetail(requireMessage(tx, address, id));
    });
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
      return {
        items: items.slice(0, limit).map(messageView),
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
      return cursorPage(
        inboxRows(tx, Boolean(includeBody))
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
          .all()
          .map(inboxView),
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
