import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Actor, CardAddress, CardCommand } from "@agent-trace/contracts";
import type { DbTransaction } from "../infra/database.js";
import { actors, cardComments, cardDependencies, commentMentions } from "../infra/schema.js";
import { requireWorkspaceCard } from "./card-scope.js";
import { DomainError } from "./errors.js";
import { can } from "./permissions.js";

type CommentCommand = Extract<CardCommand, { type: `comment.${string}` }>;
type DependencyCommand = Extract<CardCommand, { type: `dependency.${string}` }>;

function writeMentions(tx: DbTransaction, commentId: string, ids: string[]) {
  tx.delete(commentMentions).where(eq(commentMentions.commentId, commentId)).run();
  for (const actorId of new Set(ids)) {
    if (!tx.select({ id: actors.id }).from(actors).where(eq(actors.id, actorId)).get()) {
      throw new DomainError(404, "ACTOR_NOT_FOUND", "A mentioned actor was not found.");
    }
    tx.insert(commentMentions).values({ commentId, actorId }).run();
  }
}

export function applyComment(tx: DbTransaction, cardId: string, actor: Actor, cmd: CommentCommand, at: string) {
  if (cmd.type === "comment.create") {
    const id = randomUUID();
    tx.insert(cardComments)
      .values({ id, cardId, actorId: actor.id, body: cmd.body, createdAt: at, updatedAt: at })
      .run();
    writeMentions(tx, id, cmd.mentionIds);
    return id;
  }
  const comment = tx
    .select()
    .from(cardComments)
    .where(and(eq(cardComments.id, cmd.commentId), eq(cardComments.cardId, cardId)))
    .get();
  if (!comment) throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "Comment not found on this card.");
  if (comment.actorId !== actor.id && (!can(actor, "moderate") || cmd.type === "comment.edit")) {
    throw new DomainError(403, "COMMENT_AUTHOR_REQUIRED", "This action requires the comment author.");
  }
  if (cmd.type === "comment.edit") {
    if (comment.archivedAt) throw new DomainError(409, "CARD_RESOURCE_ARCHIVED", "Restore the comment first.");
    tx.update(cardComments).set({ body: cmd.body, updatedAt: at }).where(eq(cardComments.id, comment.id)).run();
    writeMentions(tx, comment.id, cmd.mentionIds);
  } else {
    tx.update(cardComments)
      .set({ archivedAt: cmd.archived ? at : null })
      .where(eq(cardComments.id, comment.id))
      .run();
  }
  return comment.id;
}

function validateTarget(tx: DbTransaction, address: CardAddress, targetId: string, relationship: "blocks" | "relates") {
  if (targetId === address.cardId) throw new DomainError(400, "DEPENDENCY_SELF", "A card cannot depend on itself.");
  requireWorkspaceCard(tx, address.workspaceId, targetId, true);
  const duplicate = tx
    .select({ id: cardDependencies.id })
    .from(cardDependencies)
    .where(
      and(
        eq(cardDependencies.cardId, address.cardId),
        eq(cardDependencies.targetId, targetId),
        eq(cardDependencies.relationship, relationship),
        isNull(cardDependencies.archivedAt),
      ),
    )
    .get();
  if (duplicate) throw new DomainError(409, "DEPENDENCY_EXISTS", "This relationship already exists.");
  if (
    relationship === "blocks" &&
    tx.get(sql`
    WITH RECURSIVE reachable(id) AS (
      SELECT ${targetId}
      UNION
      SELECT card_dependencies."targetId" FROM card_dependencies JOIN reachable
        ON card_dependencies."cardId" = reachable.id
        WHERE card_dependencies.relationship = 'blocks' AND card_dependencies."archivedAt" IS NULL
    )
    SELECT id FROM reachable WHERE id = ${address.cardId}
  `)
  ) {
    throw new DomainError(409, "DEPENDENCY_CYCLE", "This relationship would create a dependency cycle.");
  }
}

export function applyDependency(tx: DbTransaction, address: CardAddress, cmd: DependencyCommand, at: string) {
  if (cmd.type === "dependency.create") {
    validateTarget(tx, address, cmd.targetId, cmd.relationship);
    const id = randomUUID();
    tx.insert(cardDependencies)
      .values({
        id,
        cardId: address.cardId,
        targetId: cmd.targetId,
        relationship: cmd.relationship,
        createdAt: at,
      })
      .run();
    return id;
  }
  const dependency = tx
    .select()
    .from(cardDependencies)
    .where(and(eq(cardDependencies.id, cmd.dependencyId), eq(cardDependencies.cardId, address.cardId)))
    .get();
  if (!dependency) throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "Dependency not found on this card.");
  if (dependency.archivedAt && !cmd.archived) validateTarget(tx, address, dependency.targetId, dependency.relationship);
  tx.update(cardDependencies)
    .set({ archivedAt: cmd.archived ? at : null })
    .where(eq(cardDependencies.id, dependency.id))
    .run();
  return dependency.id;
}
