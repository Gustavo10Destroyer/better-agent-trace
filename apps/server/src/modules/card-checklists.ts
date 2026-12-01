import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import type { CardCommand } from "@agent-trace/contracts";
import type { DbTransaction } from "../infra/database.js";
import { cardChecklists, checklistItems } from "../infra/schema.js";
import { DomainError } from "./errors.js";
import { planInsertion } from "./ranks.js";

type ChecklistCommand = Extract<CardCommand, { type: `checklist${string}` }>;

function itemRank(tx: DbTransaction, checklistId: string, beforeId: string | null, movedId?: string) {
  const items = tx
    .select({ id: checklistItems.id, rank: checklistItems.rank })
    .from(checklistItems)
    .where(
      and(
        eq(checklistItems.checklistId, checklistId),
        isNull(checklistItems.archivedAt),
        movedId ? ne(checklistItems.id, movedId) : undefined,
      ),
    )
    .orderBy(asc(checklistItems.rank), asc(checklistItems.id))
    .all();
  const plan = planInsertion(items, beforeId);
  for (const { id, rank } of plan.updates) {
    tx.update(checklistItems).set({ rank }).where(eq(checklistItems.id, id)).run();
  }
  return plan.rank;
}

export function applyChecklist(tx: DbTransaction, cardId: string, actorId: string, cmd: ChecklistCommand, at: string) {
  if (cmd.type === "checklist.create") {
    const id = randomUUID();
    tx.insert(cardChecklists).values({ id, cardId, title: cmd.title, createdAt: at }).run();
    return id;
  }

  const list = tx
    .select()
    .from(cardChecklists)
    .where(and(eq(cardChecklists.cardId, cardId), eq(cardChecklists.id, cmd.checklistId)))
    .get();
  if (!list) throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "Checklist not found on this card.");
  if (cmd.type === "checklist.archive") {
    tx.update(cardChecklists)
      .set({ archivedAt: cmd.archived ? at : null })
      .where(eq(cardChecklists.id, list.id))
      .run();
    return list.id;
  }
  if (list.archivedAt) throw new DomainError(409, "CARD_RESOURCE_ARCHIVED", "Restore the checklist first.");
  if (cmd.type === "checklist.edit") {
    tx.update(cardChecklists).set({ title: cmd.title }).where(eq(cardChecklists.id, list.id)).run();
    return list.id;
  }
  if (cmd.type === "checklistItem.create") {
    const id = randomUUID();
    tx.insert(checklistItems)
      .values({ id, actorId, checklistId: list.id, title: cmd.title, rank: itemRank(tx, list.id, null) })
      .run();
    return id;
  }

  const item = tx
    .select()
    .from(checklistItems)
    .where(and(eq(checklistItems.checklistId, list.id), eq(checklistItems.id, cmd.itemId)))
    .get();
  if (!item) throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "Checklist item not found.");
  if (item.archivedAt && cmd.type !== "checklistItem.archive") {
    throw new DomainError(409, "CARD_RESOURCE_ARCHIVED", "Restore the checklist item first.");
  }

  const changes =
    cmd.type === "checklistItem.edit"
      ? { title: cmd.title, completed: cmd.completed }
      : cmd.type === "checklistItem.archive"
        ? { archivedAt: cmd.archived ? at : null }
        : { rank: cmd.beforeId === item.id ? item.rank : itemRank(tx, list.id, cmd.beforeId, item.id) };
  tx.update(checklistItems).set(changes).where(eq(checklistItems.id, item.id)).run();
  return item.id;
}
