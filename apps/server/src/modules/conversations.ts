import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { conversationMemberPageSchema, resourceIdSchema } from "@agent-trace/contracts";
import type { Actor, ConversationQuery, CreateConversation, PageQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, conversationMembers, conversations } from "../infra/schema.js";
import { requireWorkspaceCard } from "./card-scope.js";
import { DomainError } from "./errors.js";
import { createOnce } from "./idempotency.js";
import { cursorPage } from "./pages.js";
import { eligibleWorkspaceParticipant, requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

type Store = AgentTraceDb | DbTransaction;
export type ConversationAddress = { workspaceId: string; conversationId: string };
type Conversation = typeof conversations.$inferSelect;

const discoverable = inArray(conversations.kind, ["channel", "card"]);
const broadcast = eq(conversations.kind, "broadcast");
function joined(actorId: string) {
  return sql`(${broadcast} OR EXISTS (SELECT 1 FROM ${conversationMembers} WHERE
    ${conversationMembers.conversationId} = ${conversations.id}
    AND ${conversationMembers.actorId} = ${actorId} AND ${conversationMembers.leftAt} IS NULL))`.mapWith(Boolean);
}

function peerName(db: Store, actorId: string) {
  const peer = db
    .select({ name: actors.name })
    .from(conversationMembers)
    .innerJoin(actors, eq(actors.id, conversationMembers.actorId))
    .where(and(eq(conversationMembers.conversationId, conversations.id), ne(actors.id, actorId)))
    .limit(1);
  return sql<string | null>`CASE WHEN ${conversations.kind} = 'direct' THEN (${peer}) ELSE NULL END`;
}

function conversationScope({ workspaceId, conversationId }: ConversationAddress) {
  return and(eq(conversations.id, conversationId), eq(conversations.workspaceId, workspaceId));
}

export function requireConversation(db: Store, actor: Actor, address: ConversationAddress, memberOnly = true) {
  requireWorkspaceAccess(db, actor, address.workspaceId);
  const membership = joined(actor.id);
  const row = db
    .select({ conversation: conversations, joined: membership, peerName: peerName(db, actor.id) })
    .from(conversations)
    .where(and(conversationScope(address), memberOnly ? membership : or(discoverable, membership)))
    .get();
  if (!row) throw new DomainError(404, "CONVERSATION_NOT_FOUND", "Conversation not found.");
  return { ...row.conversation, joined: row.joined, peerName: row.peerName };
}

const participantFields = { id: actors.id, type: actors.type, avatar: actors.avatar, name: actors.name };

export function conversationMembersQuery(db: Store, address: ConversationAddress, agentsOnly: boolean) {
  if (agentsOnly) {
    return db
      .select(participantFields)
      .from(actors)
      .where(and(eq(actors.type, "agent"), eligibleWorkspaceParticipant(address.workspaceId)));
  }
  return db
    .select(participantFields)
    .from(conversationMembers)
    .innerJoin(actors, eq(actors.id, conversationMembers.actorId))
    .where(
      and(
        eq(conversationMembers.conversationId, address.conversationId),
        isNull(conversationMembers.leftAt),
        eligibleWorkspaceParticipant(address.workspaceId),
      ),
    );
}

export function requireMessagingEditor(tx: DbTransaction, actor: Actor, workspaceId: string) {
  requireWorkspaceAccess(tx, actor, workspaceId, true);
  getWorkspace(tx, workspaceId, true);
}

function requireParticipants(tx: DbTransaction, workspaceId: string, participantIds: string[]) {
  for (const id of participantIds) {
    const actor = tx
      .select()
      .from(actors)
      .where(and(eq(actors.id, id), isNull(actors.deactivatedAt), ne(actors.type, "system")))
      .get();
    if (!actor) throw new DomainError(404, "PARTICIPANT_NOT_FOUND", "Participant not found.");
    requireWorkspaceAccess(tx, actor, workspaceId);
  }
}

export class Conversations {
  constructor(private readonly db: AgentTraceDb) {}

  list(actor: Actor, workspaceId: string, { kind, cursor, limit = 50 }: ConversationQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      const membership = joined(actor.id);
      const page = cursorPage(
        tx
          .select({ conversation: conversations, joined: membership, peerName: peerName(tx, actor.id) })
          .from(conversations)
          .where(
            and(
              eq(conversations.workspaceId, workspaceId),
              or(discoverable, membership),
              kind ? eq(conversations.kind, kind) : undefined,
              cursor ? gt(conversations.id, cursor) : undefined,
            ),
          )
          .orderBy(asc(conversations.id))
          .limit(limit + 1)
          .all()
          .map((row) => ({ ...row.conversation, joined: row.joined, peerName: row.peerName })),
        limit,
      );
      return page;
    });
  }

  get(actor: Actor, address: ConversationAddress) {
    return requireConversation(this.db, actor, address, false);
  }

  members(actor: Actor, address: ConversationAddress, { cursor, limit = 50 }: PageQuery) {
    return this.db.transaction((tx) => {
      const conversation = requireConversation(tx, actor, address);
      const query = conversationMembersQuery(tx, address, conversation.kind === "broadcast").as("visible_members");
      return conversationMemberPageSchema.parse(
        cursorPage(
          tx
            .select()
            .from(query)
            .where(cursor ? gt(query.id, cursor) : undefined)
            .orderBy(asc(query.id))
            .limit(limit + 1)
            .all(),
          limit,
        ),
      );
    });
  }

  create(actor: Actor, workspaceId: string, input: CreateConversation, key?: string) {
    return this.db.transaction(
      (tx) => {
        requireMessagingEditor(tx, actor, workspaceId);
        const id = createOnce(
          tx,
          { actorId: actor.id, scope: `conversations:${workspaceId}`, key, input },
          resourceIdSchema.parse,
          () => this.#create(tx, actor, workspaceId, input),
        );
        return requireConversation(tx, actor, { workspaceId, conversationId: id }, false);
      },
      { behavior: "immediate" },
    );
  }

  #create(tx: DbTransaction, actor: Actor, workspaceId: string, input: CreateConversation) {
    let participantIds: string[] = [];
    let name: string;
    let cardId: string | undefined;
    let directKey: string | undefined;
    switch (input.kind) {
      case "direct":
        if (actor.id === input.participantId)
          throw new DomainError(400, "CONVERSATION_SELF", "Choose another participant.");
        participantIds = [input.participantId];
        directKey = [actor.id, input.participantId].sort().join(":");
        name = "Mensagem direta";
        break;
      case "group":
        participantIds = [...new Set(input.participantIds)].filter((id) => id !== actor.id);
        if (participantIds.length < 2)
          throw new DomainError(400, "CONVERSATION_GROUP_SIZE", "Choose at least two other participants.");
        name = input.name;
        break;
      case "card":
        cardId = input.cardId;
        name = requireWorkspaceCard(tx, workspaceId, input.cardId, true).title;
        break;
      case "channel":
        name = input.name;
        break;
      case "broadcast":
        name = "Broadcasts para agentes";
        break;
    }

    requireParticipants(tx, workspaceId, participantIds);
    const uniqueScope = directKey
      ? eq(conversations.directKey, directKey)
      : cardId
        ? eq(conversations.cardId, cardId)
        : input.kind === "broadcast"
          ? broadcast
          : undefined;
    const existing = uniqueScope
      ? tx
          .select()
          .from(conversations)
          .where(and(eq(conversations.workspaceId, workspaceId), uniqueScope))
          .get()
      : undefined;
    const at = new Date().toISOString();
    if (existing) {
      if (existing.kind === "card") this.#join(tx, existing.id, actor.id, at);
      return existing.id;
    }
    const id = randomUUID();
    tx.insert(conversations)
      .values({ id, workspaceId, kind: input.kind, name, cardId, directKey, createdBy: actor.id, createdAt: at })
      .run();
    tx.insert(conversationMembers)
      .values(
        [actor.id, ...participantIds].map((actorId) => ({
          conversationId: id,
          actorId,
          joinedAt: at,
        })),
      )
      .run();
    return id;
  }

  setJoined(actor: Actor, address: ConversationAddress, active: boolean) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, address.workspaceId);
        getWorkspace(tx, address.workspaceId, true);
        const conversation = requireConversation(tx, actor, address, false);
        if (conversation.kind === "broadcast") {
          throw new DomainError(
            409,
            "CONVERSATION_WORKSPACE_AUDIENCE",
            "Broadcast access follows workspace membership.",
          );
        }
        if (conversation.kind === "direct" || conversation.kind === "group") {
          throw new DomainError(
            409,
            "CONVERSATION_CLOSED_MEMBERSHIP",
            "This conversation uses its original participant list.",
          );
        }
        if (conversation.joined === active) return conversation;
        const at = new Date().toISOString();
        if (active) this.#join(tx, address.conversationId, actor.id, at);
        else
          tx.update(conversationMembers)
            .set({ leftAt: at })
            .where(
              and(
                eq(conversationMembers.conversationId, address.conversationId),
                eq(conversationMembers.actorId, actor.id),
              ),
            )
            .run();
        return { ...conversation, joined: active };
      },
      { behavior: "immediate" },
    );
  }

  #join(tx: DbTransaction, conversationId: Conversation["id"], actorId: string, at: string) {
    tx.insert(conversationMembers)
      .values({ conversationId, actorId, joinedAt: at })
      .onConflictDoUpdate({
        target: [conversationMembers.conversationId, conversationMembers.actorId],
        set: { joinedAt: at, leftAt: null },
        setWhere: sql`${conversationMembers.leftAt} IS NOT NULL`,
      })
      .run();
  }
}
