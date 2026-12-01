import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import {
  boardCatalog,
  cardArtifacts,
  cardAttachments,
  cardChecklists,
  cardDependencies,
  cardFields,
  cardLabels,
  cardProfiles,
  checklistItems,
} from "../infra/schema.js";
import type { DbTransaction } from "../infra/database.js";

export function copyCardContent(tx: DbTransaction, source: string, cardId: string, actorId: string, createdAt: string) {
  const references = tx.select().from(cardArtifacts).where(eq(cardArtifacts.cardId, source)).all();
  if (references.length)
    tx.insert(cardArtifacts)
      .values(references.map((row) => ({ ...row, cardId })))
      .run();
  const copiedAttachments = new Map<string, string>();
  for (const file of tx
    .select()
    .from(cardAttachments)
    .where(and(eq(cardAttachments.cardId, source), isNull(cardAttachments.archivedAt)))
    .all()) {
    const id = randomUUID();
    copiedAttachments.set(file.id, id);
    tx.insert(cardAttachments)
      .values({ ...file, id, cardId, createdAt, sourceAttachmentId: file.sourceAttachmentId ?? file.id })
      .run();
  }

  const profile = tx.select().from(cardProfiles).where(eq(cardProfiles.cardId, source)).get();
  if (profile) {
    let cover = profile.cover;
    if (cover?.kind === "image") {
      const attachmentId = copiedAttachments.get(cover.attachmentId);
      cover = attachmentId ? { kind: "image", attachmentId } : null;
    }
    tx.insert(cardProfiles)
      .values({ ...profile, cardId, cover })
      .run();
  }

  const labels = tx
    .select({ labelId: cardLabels.labelId })
    .from(cardLabels)
    .innerJoin(boardCatalog, eq(boardCatalog.id, cardLabels.labelId))
    .where(and(eq(cardLabels.cardId, source), isNull(boardCatalog.archivedAt)))
    .all();
  if (labels.length)
    tx.insert(cardLabels)
      .values(labels.map((label) => ({ cardId, ...label })))
      .run();
  const fields = tx
    .select({ fieldId: cardFields.fieldId, value: cardFields.value })
    .from(cardFields)
    .innerJoin(boardCatalog, eq(boardCatalog.id, cardFields.fieldId))
    .where(and(eq(cardFields.cardId, source), isNull(boardCatalog.archivedAt)))
    .all();
  if (fields.length)
    tx.insert(cardFields)
      .values(fields.map((field) => ({ cardId, ...field })))
      .run();

  const dependencies = tx
    .select()
    .from(cardDependencies)
    .where(and(eq(cardDependencies.cardId, source), isNull(cardDependencies.archivedAt)))
    .all();
  for (const entry of dependencies)
    tx.insert(cardDependencies)
      .values({ ...entry, cardId, id: randomUUID(), createdAt })
      .run();

  const lists = tx
    .select()
    .from(cardChecklists)
    .where(and(eq(cardChecklists.cardId, source), isNull(cardChecklists.archivedAt)))
    .orderBy(cardChecklists.createdAt, cardChecklists.id)
    .all();
  for (const list of lists) {
    const checklistId = randomUUID();
    tx.insert(cardChecklists)
      .values({ ...list, cardId, id: checklistId })
      .run();
    const items = tx
      .select()
      .from(checklistItems)
      .where(and(eq(checklistItems.checklistId, list.id), isNull(checklistItems.archivedAt)))
      .all();
    for (const item of items)
      tx.insert(checklistItems)
        .values({ ...item, id: randomUUID(), checklistId, actorId })
        .run();
  }
}
