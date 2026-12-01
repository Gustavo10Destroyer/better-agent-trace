import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { CardAddress, DescriptionDocument } from "@agent-trace/contracts";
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

export function captureCardContent(tx: DbTransaction, id: string) {
  const checklists = tx
    .select()
    .from(cardChecklists)
    .where(and(eq(cardChecklists.cardId, id), isNull(cardChecklists.archivedAt)))
    .orderBy(cardChecklists.createdAt, cardChecklists.id)
    .all();
  return {
    profile: tx.select().from(cardProfiles).where(eq(cardProfiles.cardId, id)).get() ?? null,
    attachments: tx
      .select()
      .from(cardAttachments)
      .where(and(eq(cardAttachments.cardId, id), isNull(cardAttachments.archivedAt)))
      .orderBy(cardAttachments.createdAt, cardAttachments.id)
      .all(),
    artifacts: tx.select().from(cardArtifacts).where(eq(cardArtifacts.cardId, id)).all(),
    labels: tx
      .select({ labelId: cardLabels.labelId })
      .from(cardLabels)
      .innerJoin(boardCatalog, eq(boardCatalog.id, cardLabels.labelId))
      .where(and(eq(cardLabels.cardId, id), isNull(boardCatalog.archivedAt)))
      .all(),
    fields: tx
      .select({ fieldId: cardFields.fieldId, value: cardFields.value })
      .from(cardFields)
      .innerJoin(boardCatalog, eq(boardCatalog.id, cardFields.fieldId))
      .where(and(eq(cardFields.cardId, id), isNull(boardCatalog.archivedAt)))
      .all(),
    dependencies: tx
      .select()
      .from(cardDependencies)
      .where(and(eq(cardDependencies.cardId, id), isNull(cardDependencies.archivedAt)))
      .all(),
    checklists: checklists.map((list) => ({
      list,
      items: tx
        .select()
        .from(checklistItems)
        .where(and(eq(checklistItems.checklistId, list.id), isNull(checklistItems.archivedAt)))
        .orderBy(checklistItems.rank, checklistItems.id)
        .all(),
    })),
  };
}

type Content = ReturnType<typeof captureCardContent>;
type Json = DescriptionDocument["document"][string];

function rewriteLinks(value: Json, rewrite: (url: string) => string): Json {
  if (Array.isArray(value)) return value.map((entry) => rewriteLinks(entry, rewrite));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      (key === "src" || key === "href") && typeof entry === "string" ? rewrite(entry) : rewriteLinks(entry, rewrite),
    ]),
  );
}

export function materializeCardContent(
  tx: DbTransaction,
  content: Content,
  cardId: string,
  actorId: string,
  createdAt: string,
  {
    catalog,
    target,
    attachmentUrl,
    resetProgress = false,
  }: {
    catalog?: Map<string, string>;
    target?: (id: string) => string | undefined;
    attachmentUrl?: (value: string, copied: ReadonlyMap<string, string>) => string;
    resetProgress?: boolean;
  } = {},
) {
  if (content.artifacts.length)
    tx.insert(cardArtifacts)
      .values(content.artifacts.map((row) => ({ ...row, cardId })))
      .run();

  const copiedAttachments = new Map<string, string>();
  for (const file of content.attachments) {
    const id = randomUUID();
    copiedAttachments.set(file.id, id);
    tx.insert(cardAttachments)
      .values({ ...file, id, cardId, createdAt, sourceAttachmentId: file.sourceAttachmentId ?? file.id })
      .run();
  }
  if (content.profile) {
    let { cover, description } = content.profile;
    if (cover?.kind === "image") {
      const attachmentId = copiedAttachments.get(cover.attachmentId);
      cover = attachmentId ? { kind: "image", attachmentId } : null;
    }
    if (description && attachmentUrl && copiedAttachments.size) {
      const rewrite = (url: string) => attachmentUrl(url, copiedAttachments);
      description = {
        ...description,
        document: Object.fromEntries(
          Object.entries(description.document).map(([key, value]) => [key, rewriteLinks(value, rewrite)]),
        ),
      };
    }
    tx.insert(cardProfiles)
      .values({ ...content.profile, cardId, cover, description })
      .run();
  }
  for (const { labelId } of content.labels) {
    const id = catalog ? catalog.get(labelId) : labelId;
    if (id) tx.insert(cardLabels).values({ cardId, labelId: id }).run();
  }
  for (const { fieldId, value } of content.fields) {
    const id = catalog ? catalog.get(fieldId) : fieldId;
    if (id) tx.insert(cardFields).values({ cardId, fieldId: id, value }).run();
  }
  for (const entry of content.dependencies) {
    const targetId = target ? target(entry.targetId) : entry.targetId;
    if (targetId)
      tx.insert(cardDependencies)
        .values({ ...entry, targetId, cardId, id: randomUUID(), createdAt })
        .run();
  }
  for (const [index, { list, items }] of content.checklists.entries()) {
    const checklistId = randomUUID();
    tx.insert(cardChecklists)
      .values({
        ...list,
        cardId,
        id: checklistId,
        createdAt: new Date(Date.parse(createdAt) + index).toISOString(),
      })
      .run();
    for (const [offset, item] of items.entries())
      tx.insert(checklistItems)
        .values({
          ...item,
          id: randomUUID(),
          checklistId,
          actorId,
          rank: (offset + 1) * 1024,
          completed: !resetProgress && item.completed,
        })
        .run();
  }
}

export function attachmentLink(source: string, destination: string) {
  return (value: string, copied: ReadonlyMap<string, string>) => {
    const prefix = value.indexOf(source);
    if (prefix < 0) return value;
    const origin = value.slice(0, prefix);
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return value;
    const [id] = value.slice(prefix + source.length).split(/[?#]/, 1);
    const replacement = id && copied.get(id);
    if (!replacement) return value;
    return origin + destination + replacement + value.slice(prefix + source.length + id.length);
  };
}

export function copyCardContent(
  tx: DbTransaction,
  { cardId: source, workspaceId, boardId }: CardAddress,
  cardId: string,
  actorId: string,
  createdAt: string,
) {
  const base = `/api/v1/workspaces/${workspaceId}/boards/${boardId}/cards/`;
  materializeCardContent(tx, captureCardContent(tx, source), cardId, actorId, createdAt, {
    attachmentUrl: attachmentLink(`${base}${source}/attachments/`, `${base}${cardId}/attachments/`),
  });
}
