import { and, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { cardSchema } from "@agent-trace/contracts";
import type { BoardAddress, CardAddress, EventEnvelope } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { kanbanItems } from "../infra/schema.js";
import { DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { getWorkspace } from "./workspaces.js";

export type CardConnection = AgentTraceDb | DbTransaction;
const list = alias(kanbanItems, "card_list");

export function requireBoard(db: CardConnection, address: BoardAddress, active = false) {
  getWorkspace(db, address.workspaceId, active);
  const board = db
    .select()
    .from(kanbanItems)
    .where(
      and(
        eq(kanbanItems.workspaceId, address.workspaceId),
        eq(kanbanItems.id, address.boardId),
        eq(kanbanItems.kind, "board"),
      ),
    )
    .get();
  if (!board) throw new DomainError(404, "KANBAN_ITEM_NOT_FOUND", "Board not found in this workspace.");
  if (active && board.archivedAt) throw new DomainError(409, "KANBAN_ITEM_ARCHIVED", "Restore the board first.");
  return board;
}

export function requireCard(db: CardConnection, address: CardAddress, active = false) {
  requireBoard(db, address, active);
  const result = db
    .select({ card: kanbanItems, listArchivedAt: list.archivedAt })
    .from(kanbanItems)
    .innerJoin(list, and(eq(kanbanItems.parentId, list.id), eq(list.parentId, address.boardId), eq(list.kind, "list")))
    .where(
      and(
        eq(kanbanItems.workspaceId, address.workspaceId),
        eq(kanbanItems.id, address.cardId),
        eq(kanbanItems.kind, "card"),
      ),
    )
    .get();
  if (!result) throw new DomainError(404, "KANBAN_ITEM_NOT_FOUND", "Card not found within this board.");
  if (active && (result.card.archivedAt || result.listArchivedAt)) {
    throw new DomainError(409, "KANBAN_ITEM_ARCHIVED", "Restore the card or its list first.");
  }
  return cardSchema.parse(result.card);
}

export function requireWorkspaceCard(db: CardConnection, workspaceId: string, cardId: string, active = false) {
  const location = db
    .select({ boardId: list.parentId })
    .from(kanbanItems)
    .innerJoin(list, and(eq(kanbanItems.parentId, list.id), eq(list.kind, "list")))
    .where(and(eq(kanbanItems.id, cardId), eq(kanbanItems.workspaceId, workspaceId), eq(kanbanItems.kind, "card")))
    .get();
  if (!location?.boardId) throw new DomainError(404, "KANBAN_ITEM_NOT_FOUND", "Card not found in this workspace.");
  return requireCard(db, { workspaceId, cardId, boardId: location.boardId }, active);
}

export function reviseCard(
  tx: DbTransaction,
  address: CardAddress,
  actorId: string,
  revision: number,
  action: string,
  entityId?: string,
  changes?: EventEnvelope["payload"],
) {
  const now = new Date().toISOString();
  const row = tx
    .update(kanbanItems)
    .set({ updatedAt: now, revision: revision + 1 })
    .where(eq(kanbanItems.id, address.cardId))
    .returning()
    .get();
  appendEvent(tx, {
    workspaceId: address.workspaceId,
    actorId,
    entityId: row.id,
    occurredAt: now,
    type: action,
    payload: {
      ...changes,
      boardId: address.boardId,
      revision: row.revision,
      ...(entityId ? { childId: entityId } : {}),
    },
  });
  return cardSchema.parse(row);
}
