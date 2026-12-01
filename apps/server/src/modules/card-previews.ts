import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { BoardAddress, CardPreview } from "@agent-trace/contracts";
import type { DbTransaction } from "../infra/database.js";
import {
  boardCatalog,
  cardChecklists,
  cardAttachments,
  cardComments,
  cardDependencies,
  cardLabels,
  cardProfiles,
  checklistItems,
  kanbanItems,
} from "../infra/schema.js";

const lists = alias(kanbanItems, "preview_lists");

export function cardPreviews(tx: DbTransaction, { workspaceId, boardId }: BoardAddress) {
  const visible = tx
    .select({ id: kanbanItems.id })
    .from(kanbanItems)
    .innerJoin(lists, eq(kanbanItems.parentId, lists.id))
    .where(
      and(
        eq(kanbanItems.workspaceId, workspaceId),
        eq(kanbanItems.kind, "card"),
        isNull(kanbanItems.archivedAt),
        eq(lists.parentId, boardId),
        isNull(lists.archivedAt),
      ),
    )
    .as("visible_cards");
  const previews = new Map<string, CardPreview>();
  function preview(cardId: string) {
    const existing = previews.get(cardId);
    if (existing) return existing;
    const empty = {
      startDate: null,
      dueDate: null,
      cover: null,
      labels: [],
      counts: { comments: 0, attachments: 0, dependencies: 0 },
      progress: { completed: 0, total: 0 },
    };
    previews.set(cardId, empty);
    return previews.get(cardId)!;
  }
  const profiles = tx
    .select({
      cardId: cardProfiles.cardId,
      startDate: cardProfiles.startDate,
      dueDate: cardProfiles.dueDate,
      cover: cardProfiles.cover,
    })
    .from(cardProfiles)
    .innerJoin(visible, eq(cardProfiles.cardId, visible.id))
    .all();
  for (const { cardId, ...profile } of profiles) Object.assign(preview(cardId), profile);

  const labels = tx
    .select({ cardId: cardLabels.cardId, labelId: cardLabels.labelId, def: boardCatalog.definition })
    .from(cardLabels)
    .innerJoin(visible, eq(cardLabels.cardId, visible.id))
    .innerJoin(boardCatalog, eq(cardLabels.labelId, boardCatalog.id))
    .where(isNull(boardCatalog.archivedAt))
    .orderBy(asc(boardCatalog.createdAt), asc(boardCatalog.id))
    .all();
  for (const { cardId, labelId, def } of labels) {
    if (def.kind === "label") preview(cardId).labels.push({ id: labelId, color: def.color, title: def.title });
  }

  const counts = tx
    .select({
      cardId: cardChecklists.cardId,
      total: sql<number>`count(*)`,
      done: sql<number>`sum(${checklistItems.completed})`,
    })
    .from(checklistItems)
    .innerJoin(cardChecklists, eq(checklistItems.checklistId, cardChecklists.id))
    .innerJoin(visible, eq(cardChecklists.cardId, visible.id))
    .where(and(isNull(checklistItems.archivedAt), isNull(cardChecklists.archivedAt)))
    .groupBy(cardChecklists.cardId)
    .all();
  for (const { cardId, done, total } of counts) preview(cardId).progress = { completed: done, total };
  const metrics = {
    comments: cardComments,
    attachments: cardAttachments,
    dependencies: cardDependencies,
  } as const;
  for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) {
    const table = metrics[key];
    const rows = tx
      .select({ cardId: table.cardId, total: sql<number>`count(*)` })
      .from(table)
      .innerJoin(visible, eq(table.cardId, visible.id))
      .where(isNull(table.archivedAt))
      .groupBy(table.cardId)
      .all();
    for (const row of rows) preview(row.cardId).counts![key] = row.total;
  }
  return previews;
}
