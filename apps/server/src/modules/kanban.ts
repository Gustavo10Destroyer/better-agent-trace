import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { boardSchema, cardSchema, kanbanItemSchema, listSchema } from "@agent-trace/contracts";
import type { CardAddress, KanbanCard, KanbanPageQuery, KanbanScope, KanbanSnapshot } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { kanbanItems } from "../infra/schema.js";
import { copyCardContent } from "./card-copy.js";
import { requireCard } from "./card-scope.js";
import { cardPreviews } from "./card-previews.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent, latestSequence } from "./events.js";
import { createOnce } from "./idempotency.js";
import { planInsertion, rankBetween } from "./ranks.js";
import { assertSessionOwner } from "./sessions.js";
import { archiveTaskLeases } from "./task-leases.js";
import { getWorkspace } from "./workspaces.js";

type Connection = AgentTraceDb | DbTransaction;
type Collection = { workspaceId: string; kind: KanbanScope["kind"]; parentId: string | null };
type Row = typeof kanbanItems.$inferSelect;

const lane = alias(kanbanItems, "lane");
const ordering = [asc(kanbanItems.rank), asc(kanbanItems.id)] as const;

function matches({ workspaceId, kind, parentId }: Collection) {
  return and(
    eq(kanbanItems.workspaceId, workspaceId),
    eq(kanbanItems.kind, kind),
    parentId === null ? isNull(kanbanItems.parentId) : eq(kanbanItems.parentId, parentId),
  );
}

function getItem(db: Connection, collection: Collection, id: string, active = false, boardId?: string): Row {
  const item = db
    .select()
    .from(kanbanItems)
    .where(and(matches(collection), eq(kanbanItems.id, id)))
    .get();
  if (
    !item &&
    boardId &&
    db
      .select({ id: kanbanItems.id })
      .from(kanbanItems)
      .innerJoin(lane, eq(lane.id, kanbanItems.parentId))
      .where(
        and(
          eq(kanbanItems.id, id),
          eq(kanbanItems.workspaceId, collection.workspaceId),
          eq(kanbanItems.kind, "card"),
          eq(lane.parentId, boardId),
        ),
      )
      .get()
  ) {
    throw new DomainError(409, "ORDER_CONFLICT", "The card moved to a different list. Refresh the board.");
  }
  if (!item) throw new DomainError(404, "KANBAN_ITEM_NOT_FOUND", "The item does not exist in this collection.");
  if (active && item.archivedAt)
    throw new DomainError(409, "KANBAN_ITEM_ARCHIVED", "Restore the item before editing it.");
  return item;
}

function resolveCollection(db: Connection, scope: KanbanScope, active = false): Collection {
  const { workspaceId, kind } = scope;
  getWorkspace(db, workspaceId, active);
  if (scope.kind === "board") return { workspaceId, kind, parentId: null };
  getItem(db, { workspaceId, kind: "board", parentId: null }, scope.boardId, active);
  if (scope.kind === "list") return { workspaceId, kind, parentId: scope.boardId };
  getItem(db, { workspaceId, kind: "list", parentId: scope.boardId }, scope.listId, active);
  return { workspaceId, kind, parentId: scope.listId };
}

export function reserveRank(tx: DbTransaction, collection: Collection, beforeId: string | null, movingId?: string) {
  const activeSiblings = and(
    matches(collection),
    isNull(kanbanItems.archivedAt),
    movingId ? ne(kanbanItems.id, movingId) : undefined,
  );
  const right =
    beforeId === null
      ? undefined
      : tx
          .select({ id: kanbanItems.id, rank: kanbanItems.rank })
          .from(kanbanItems)
          .where(and(activeSiblings, eq(kanbanItems.id, beforeId)))
          .get();
  if (beforeId && !right)
    throw new DomainError(409, "ORDER_CONFLICT", "The destination item is no longer in this list.");
  const left = tx
    .select({ rank: kanbanItems.rank })
    .from(kanbanItems)
    .where(
      and(
        activeSiblings,
        right
          ? or(lt(kanbanItems.rank, right.rank), and(eq(kanbanItems.rank, right.rank), lt(kanbanItems.id, right.id)))
          : undefined,
      ),
    )
    .orderBy(desc(kanbanItems.rank), desc(kanbanItems.id))
    .limit(1)
    .get();
  const freeRank = rankBetween(left?.rank ?? 0, right?.rank);
  if (freeRank !== undefined) return freeRank;

  const siblings = tx
    .select({ id: kanbanItems.id, rank: kanbanItems.rank })
    .from(kanbanItems)
    .where(activeSiblings)
    .orderBy(...ordering)
    .all();
  const { rank, updates } = planInsertion(siblings, beforeId);
  for (const update of updates) {
    tx.update(kanbanItems).set({ rank: update.rank }).where(eq(kanbanItems.id, update.id)).run();
  }
  return rank;
}

function parentKind(kind: KanbanScope["kind"]) {
  return kind === "board" ? null : kind === "list" ? "board" : "list";
}

function checkedCursor(cursor: string | undefined) {
  if (!cursor) return undefined;
  const [rankPart, id] = cursor.split(".");
  const rank = Number(rankPart);
  if (!id || !Number.isSafeInteger(rank) || rank < 1) {
    throw new DomainError(400, "INVALID_CURSOR", "The page cursor is invalid.");
  }
  return { rank, id };
}

function boardIdOf(scope: KanbanScope, itemId: string) {
  return scope.kind === "board" ? itemId : scope.boardId;
}

export class Kanban {
  constructor(private readonly db: AgentTraceDb) {}

  list(scope: KanbanScope, { cursor, limit = 50, status = "active" }: KanbanPageQuery) {
    const collection = resolveCollection(this.db, scope);
    const after = checkedCursor(cursor);
    const rows = this.db
      .select()
      .from(kanbanItems)
      .where(
        and(
          matches(collection),
          status === "active" ? isNull(kanbanItems.archivedAt) : isNotNull(kanbanItems.archivedAt),
          after
            ? or(gt(kanbanItems.rank, after.rank), and(eq(kanbanItems.rank, after.rank), gt(kanbanItems.id, after.id)))
            : undefined,
        ),
      )
      .orderBy(...ordering)
      .limit(limit + 1)
      .all();
    const last = rows.length > limit ? rows[limit - 1] : undefined;
    return {
      items: rows.slice(0, limit).map((row) => kanbanItemSchema.parse(row)),
      nextCursor: last ? `${last.rank}.${last.id}` : null,
    };
  }

  get(scope: KanbanScope, id: string) {
    return kanbanItemSchema.parse(getItem(this.db, resolveCollection(this.db, scope), id));
  }

  snapshot(workspaceId: string, selectedBoardId?: string): KanbanSnapshot {
    return this.db.transaction((tx) => {
      getWorkspace(tx, workspaceId);
      const sequence = latestSequence(tx, workspaceId);
      const boards = tx
        .select()
        .from(kanbanItems)
        .where(and(matches({ workspaceId, kind: "board", parentId: null }), isNull(kanbanItems.archivedAt)))
        .orderBy(...ordering)
        .all()
        .map((row) => boardSchema.parse(row));
      const board = boards.find((item) => item.id === selectedBoardId) ?? boards[0] ?? null;
      if (!board) return { sequence, boards, board, lanes: [] };

      const lists = tx
        .select()
        .from(kanbanItems)
        .where(and(matches({ workspaceId, kind: "list", parentId: board.id }), isNull(kanbanItems.archivedAt)))
        .orderBy(...ordering)
        .all()
        .map((row) => listSchema.parse(row));
      const cards = tx
        .select({ card: kanbanItems })
        .from(kanbanItems)
        .innerJoin(lane, and(eq(lane.id, kanbanItems.parentId), eq(lane.parentId, board.id), isNull(lane.archivedAt)))
        .where(
          and(eq(kanbanItems.workspaceId, workspaceId), eq(kanbanItems.kind, "card"), isNull(kanbanItems.archivedAt)),
        )
        .orderBy(...ordering)
        .all();
      const previews = cardPreviews(tx, { workspaceId, boardId: board.id });
      const cardsByList = new Map<string, KanbanCard[]>();
      for (const { card: row } of cards) {
        const card = cardSchema.parse({ ...row, preview: previews.get(row.id) });
        const siblings = cardsByList.get(card.parentId);
        if (siblings) siblings.push(card);
        else cardsByList.set(card.parentId, [card]);
      }
      return { sequence, boards, board, lanes: lists.map((list) => ({ list, cards: cardsByList.get(list.id) ?? [] })) };
    });
  }

  create(actorId: string, scope: KanbanScope, title: string, key?: string, sessionId?: string) {
    return this.db.transaction(
      (tx) => {
        const collection = resolveCollection(tx, scope);
        return createOnce(
          tx,
          {
            actorId,
            scope: `kanban:${scope.kind}:${scope.workspaceId}:${collection.parentId ?? ""}`,
            key,
            input: { title, ...(sessionId ? { sessionId } : {}) },
          },
          (value) => kanbanItemSchema.parse(value),
          () => {
            resolveCollection(tx, scope, true);
            assertSessionOwner(tx, scope.workspaceId, actorId, sessionId, true);
            const at = new Date().toISOString();
            const item = tx
              .insert(kanbanItems)
              .values({
                ...collection,
                parentKind: parentKind(scope.kind),
                id: randomUUID(),
                title,
                rank: reserveRank(tx, collection, null),
                createdAt: at,
                updatedAt: at,
              })
              .returning()
              .get();
            appendEvent(tx, {
              type: `${scope.kind}.created`,
              workspaceId: scope.workspaceId,
              actorId,
              ...(sessionId ? { sessionId } : {}),
              entityId: item.id,
              occurredAt: at,
              payload: {
                boardId: boardIdOf(scope, item.id),
                parentId: item.parentId,
                title: item.title,
                revision: item.revision,
              },
            });
            return kanbanItemSchema.parse(item);
          },
        );
      },
      { behavior: "immediate" },
    );
  }

  duplicate(actorId: string, address: CardAddress, revision: number, title: string, key?: string) {
    return this.db.transaction(
      (tx) => {
        requireCard(tx, address);
        return createOnce(
          tx,
          { actorId, scope: `card-copy:${address.cardId}`, key, input: { revision, title } },
          (value) => cardSchema.parse(value),
          () => {
            const source = requireCard(tx, address, true);
            checkRevision(source, revision);
            const at = new Date().toISOString();
            const collection = { workspaceId: address.workspaceId, parentId: source.parentId, kind: "card" } as const;
            const item = tx
              .insert(kanbanItems)
              .values({
                ...collection,
                id: randomUUID(),
                parentKind: "list",
                title,
                rank: reserveRank(tx, collection, null),
                createdAt: at,
                updatedAt: at,
              })
              .returning()
              .get();
            copyCardContent(tx, address, item.id, actorId, at);
            appendEvent(tx, {
              workspaceId: address.workspaceId,
              actorId,
              entityId: item.id,
              type: "card.duplicated",
              occurredAt: at,
              payload: {
                boardId: address.boardId,
                parentId: item.parentId,
                sourceCardId: source.id,
                title,
                revision: item.revision,
              },
            });
            return cardSchema.parse(item);
          },
        );
      },
      { behavior: "immediate" },
    );
  }

  edit(actorId: string, scope: KanbanScope, id: string, revision: number, title: string, sessionId?: string) {
    return this.change(
      actorId,
      scope,
      id,
      revision,
      "updated",
      (item) => (item.title === title ? null : { title }),
      sessionId,
    );
  }

  complete(
    actorId: string,
    scope: Extract<KanbanScope, { kind: "card" }>,
    id: string,
    revision: number,
    completed: boolean,
    sessionId?: string,
  ) {
    return this.change(
      actorId,
      scope,
      id,
      revision,
      "completion_changed",
      (item) => (item.completed === completed ? null : { completed }),
      sessionId,
    );
  }

  archive(actorId: string, scope: KanbanScope, id: string, revision: number, archived: boolean, sessionId?: string) {
    return this.change(
      actorId,
      scope,
      id,
      revision,
      archived ? "archived" : "restored",
      (item, tx, collection, at) => {
        if (Boolean(item.archivedAt) === archived) return null;
        if (archived) archiveTaskLeases(tx, scope.workspaceId, actorId, at, item);
        return archived ? { archivedAt: at } : { archivedAt: null, rank: reserveRank(tx, collection, null) };
      },
      sessionId,
      true,
    );
  }

  move(
    actorId: string,
    scope: KanbanScope,
    id: string,
    revision: number,
    beforeId: string | null,
    destinationListId?: string,
    sessionId?: string,
  ) {
    return this.change(
      actorId,
      scope,
      id,
      revision,
      "moved",
      (item, tx, source) => {
        const destination =
          scope.kind === "card" && destinationListId && destinationListId !== scope.listId
            ? resolveCollection(tx, { ...scope, listId: destinationListId }, true)
            : source;
        if (destination.parentId === source.parentId && beforeId === item.id) return null;
        const rank = reserveRank(tx, destination, beforeId, item.id);
        return { rank, parentId: destination.parentId };
      },
      sessionId,
      false,
      beforeId,
    );
  }

  private change(
    actorId: string,
    scope: KanbanScope,
    id: string,
    revision: number,
    action: string,
    update: (
      item: Row,
      tx: DbTransaction,
      collection: Collection,
      at: string,
    ) => Partial<Pick<Row, "title" | "completed" | "archivedAt" | "rank" | "parentId">> | null,
    sessionId?: string,
    allowArchived = false,
    beforeId?: string | null,
  ) {
    return this.db.transaction(
      (tx) => {
        const collection = resolveCollection(tx, scope, true);
        assertSessionOwner(tx, scope.workspaceId, actorId, sessionId, true);
        const current = getItem(tx, collection, id, !allowArchived, scope.kind === "card" ? scope.boardId : undefined);
        checkRevision(current, revision);
        const at = new Date().toISOString();
        const changes = update(current, tx, collection, at);
        if (!changes) return kanbanItemSchema.parse(current);

        const item = tx
          .update(kanbanItems)
          .set({ ...changes, updatedAt: at, revision: revision + 1 })
          .where(eq(kanbanItems.id, id))
          .returning()
          .get();
        appendEvent(tx, {
          type: `${scope.kind}.${action}`,
          workspaceId: scope.workspaceId,
          entityId: id,
          actorId,
          ...(sessionId ? { sessionId } : {}),
          occurredAt: at,
          payload: {
            boardId: boardIdOf(scope, id),
            fromParentId: current.parentId,
            parentId: item.parentId,
            title: item.title,
            completed: item.completed,
            revision: item.revision,
            ...(beforeId !== undefined ? { beforeId } : {}),
          },
        });
        return kanbanItemSchema.parse(item);
      },
      { behavior: "immediate" },
    );
  }
}
