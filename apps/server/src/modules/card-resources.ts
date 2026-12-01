import { and, asc, eq, exists, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import type { BoardAddress, CardAddress, CardResourcesQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import {
  actors,
  boardCatalog,
  cardAttachments,
  cardChecklists,
  cardComments,
  cardDependencies,
  cardFields,
  cardLabels,
  checklistItems,
  kanbanItems,
} from "../infra/schema.js";
import { readComments, requireAttachment } from "./card-details.js";
import { requireBoard, requireCard } from "./card-scope.js";
import { DomainError } from "./errors.js";
import { cursorPage } from "./pages.js";

type Selection = CardResourcesQuery & { id?: string };
function statusFilter(column: SQLWrapper, status: Selection["status"] = "active") {
  return status === "all" ? undefined : status === "archived" ? isNotNull(column) : isNull(column);
}
function selectResource(id: SQLWrapper, archived: SQLWrapper, selection: Selection) {
  if (selection.id) return eq(id, selection.id);
  return and(statusFilter(archived, selection.status), selection.cursor ? gt(id, selection.cursor) : undefined);
}
function required<T>(item: T | undefined) {
  if (!item)
    throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "This resource was not found in the requested scope.");
  return item;
}

const checklistSummary = {
  id: cardChecklists.id,
  title: cardChecklists.title,
  archivedAt: cardChecklists.archivedAt,
  progress: {
    completed: sql<number>`(SELECT count(*) FROM checklist_items i
      WHERE i."checklistId" = "card_checklists"."id" AND i."archivedAt" IS NULL AND i.completed = 1)`,
    total: sql<number>`(SELECT count(*) FROM checklist_items i
      WHERE i."checklistId" = "card_checklists"."id" AND i."archivedAt" IS NULL)`,
  },
};

export class CardResources {
  constructor(private readonly db: AgentTraceDb) {}

  private withinCard<T>(address: CardAddress, load: (tx: DbTransaction) => T) {
    return this.db.transaction((tx) => {
      requireCard(tx, address);
      return load(tx);
    });
  }

  checklists(address: CardAddress, query: Selection) {
    return this.withinCard(address, (tx) => {
      const limit = query.limit ?? 50;
      const rows = tx
        .select(checklistSummary)
        .from(cardChecklists)
        .where(
          and(
            eq(cardChecklists.cardId, address.cardId),
            selectResource(cardChecklists.id, cardChecklists.archivedAt, query),
          ),
        )
        .orderBy(asc(cardChecklists.id))
        .limit(limit + 1)
        .all();
      return cursorPage(rows, limit);
    });
  }

  checklistItems(address: CardAddress, checklistId: string, query: Selection) {
    return this.withinCard(address, (tx) => {
      required(
        tx
          .select({ id: cardChecklists.id })
          .from(cardChecklists)
          .where(and(eq(cardChecklists.cardId, address.cardId), eq(cardChecklists.id, checklistId)))
          .get(),
      );
      const [rank, id] = query.cursor?.split(".") ?? [];
      const after = id
        ? or(
            gt(checklistItems.rank, Number(rank)),
            and(eq(checklistItems.rank, Number(rank)), gt(checklistItems.id, id)),
          )
        : undefined;
      const limit = query.limit ?? 50;
      const rows = tx
        .select()
        .from(checklistItems)
        .where(
          and(
            eq(checklistItems.checklistId, checklistId),
            query.id
              ? eq(checklistItems.id, query.id)
              : and(statusFilter(checklistItems.archivedAt, query.status), after),
          ),
        )
        .orderBy(asc(checklistItems.rank), asc(checklistItems.id))
        .limit(limit + 1)
        .all();
      const last = rows.length > limit ? rows[limit - 1] : undefined;
      return { items: rows.slice(0, limit), nextCursor: last ? `${last.rank}.${last.id}` : null };
    });
  }

  comments(address: CardAddress, query: CardResourcesQuery) {
    return this.withinCard(address, (tx) => {
      const limit = query.limit ?? 50;
      const rows = tx
        .select({
          id: cardComments.id,
          actorId: cardComments.actorId,
          actorName: actors.name,
          createdAt: cardComments.createdAt,
          updatedAt: cardComments.updatedAt,
          archivedAt: cardComments.archivedAt,
        })
        .from(cardComments)
        .innerJoin(actors, eq(actors.id, cardComments.actorId))
        .where(
          and(eq(cardComments.cardId, address.cardId), selectResource(cardComments.id, cardComments.archivedAt, query)),
        )
        .orderBy(asc(cardComments.id))
        .limit(limit + 1)
        .all();
      return cursorPage(rows, limit);
    });
  }

  comment(address: CardAddress, id: string) {
    return this.withinCard(address, (tx) => required(readComments(tx, address.cardId, id)[0]));
  }

  dependencies(address: CardAddress, query: Selection) {
    return this.withinCard(address, (tx) => {
      const limit = query.limit ?? 50;
      const rows = tx
        .select({
          id: cardDependencies.id,
          targetId: cardDependencies.targetId,
          targetTitle: kanbanItems.title,
          relationship: cardDependencies.relationship,
          archivedAt: cardDependencies.archivedAt,
        })
        .from(cardDependencies)
        .innerJoin(kanbanItems, eq(kanbanItems.id, cardDependencies.targetId))
        .where(
          and(
            eq(cardDependencies.cardId, address.cardId),
            selectResource(cardDependencies.id, cardDependencies.archivedAt, query),
          ),
        )
        .orderBy(asc(cardDependencies.id))
        .limit(limit + 1)
        .all();
      return cursorPage(rows, limit);
    });
  }

  attachments(address: CardAddress, query: CardResourcesQuery) {
    return this.withinCard(address, (tx) => {
      const limit = query.limit ?? 50;
      const rows = tx
        .select()
        .from(cardAttachments)
        .where(
          and(
            eq(cardAttachments.cardId, address.cardId),
            selectResource(cardAttachments.id, cardAttachments.archivedAt, query),
          ),
        )
        .orderBy(asc(cardAttachments.id))
        .limit(limit + 1)
        .all();
      return cursorPage(rows, limit);
    });
  }

  attachment(address: CardAddress, id: string) {
    return this.withinCard(address, (tx) => requireAttachment(tx, address.cardId, id));
  }

  definitions(address: BoardAddress | CardAddress, kind: "label" | "field", query: Selection) {
    return this.db.transaction((tx) => {
      let assigned: SQL | undefined;
      if ("cardId" in address) {
        requireCard(tx, address);
        assigned =
          kind === "label"
            ? exists(
                tx
                  .select({ id: cardLabels.labelId })
                  .from(cardLabels)
                  .where(and(eq(cardLabels.cardId, address.cardId), eq(cardLabels.labelId, boardCatalog.id))),
              )
            : exists(
                tx
                  .select({ id: cardFields.fieldId })
                  .from(cardFields)
                  .where(and(eq(cardFields.cardId, address.cardId), eq(cardFields.fieldId, boardCatalog.id))),
              );
      } else {
        requireBoard(tx, address);
      }
      const limit = query.limit ?? 50;
      const rows = tx
        .select()
        .from(boardCatalog)
        .where(
          and(
            eq(boardCatalog.boardId, address.boardId),
            sql`json_extract(${boardCatalog.definition}, '$.kind') = ${kind}`,
            assigned,
            selectResource(boardCatalog.id, boardCatalog.archivedAt, query),
          ),
        )
        .orderBy(asc(boardCatalog.id))
        .limit(limit + 1)
        .all();
      return cursorPage(rows, limit);
    });
  }

  field(address: CardAddress, fieldId: string) {
    return this.withinCard(address, (tx) => {
      const row = tx
        .select({
          id: boardCatalog.id,
          revision: boardCatalog.revision,
          definition: boardCatalog.definition,
          archivedAt: boardCatalog.archivedAt,
          value: cardFields.value,
        })
        .from(cardFields)
        .innerJoin(boardCatalog, eq(cardFields.fieldId, boardCatalog.id))
        .where(
          and(
            eq(cardFields.cardId, address.cardId),
            eq(cardFields.fieldId, fieldId),
            eq(boardCatalog.boardId, address.boardId),
          ),
        )
        .get();
      return required(row);
    });
  }
}
