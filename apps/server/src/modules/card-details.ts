import { and, asc, desc, eq, lt } from "drizzle-orm";
import {
  DescriptionError,
  descriptionMarkdown,
  publishDescription,
  replaceDescriptionBlock,
} from "@agent-trace/editor";
import { cardDetailsSchema, cardExpansionSchema, cardSchema } from "@agent-trace/contracts";
import type { Actor, CardAddress, CardCommand, CardProjection, CardProjectionQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import {
  actors,
  artifacts,
  cardArtifacts,
  cardAttachments,
  cardChecklists,
  cardComments,
  cardDependencies,
  cardFields,
  cardLabels,
  cardProfiles,
  checklistItems,
  commentMentions,
  events,
  kanbanItems,
} from "../infra/schema.js";
import { checkRevision, DomainError } from "./errors.js";
import { acceptsField, requireDefinition } from "./board-catalog.js";
import { applyChecklist } from "./card-checklists.js";
import { applyComment, applyDependency } from "./card-relations.js";
import { requireCard, reviseCard } from "./card-scope.js";
import type { CardConnection } from "./card-scope.js";
import { setCardArtifact } from "./knowledge-references.js";
import { createOnce } from "./idempotency.js";

function group<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const current = groups.get(id);
    if (current) current.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

export function requireAttachment(tx: CardConnection, cardId: string, id: string, active = false) {
  const entry = tx
    .select()
    .from(cardAttachments)
    .where(and(eq(cardAttachments.cardId, cardId), eq(cardAttachments.id, id)))
    .get();
  if (!entry) throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "Attachment not found on this card.");
  if (active && entry.archivedAt) throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "Attachment is archived.");
  return entry;
}

function profile(tx: CardConnection, cardId: string) {
  return tx.select().from(cardProfiles).where(eq(cardProfiles.cardId, cardId)).get();
}

function writeProfile(
  tx: DbTransaction,
  cardId: string,
  entry: Partial<Pick<typeof cardProfiles.$inferInsert, "description" | "startDate" | "dueDate" | "cover">>,
) {
  tx.insert(cardProfiles)
    .values({ cardId, ...entry })
    .onConflictDoUpdate({ target: cardProfiles.cardId, set: entry })
    .run();
}

function commandChanges(tx: DbTransaction, cardId: string, command: CardCommand) {
  if (command.type === "description.block.replace") return { blockIndex: command.index };
  if (command.type === "dates.set") {
    const saved = profile(tx, cardId);
    return {
      valueChanged: (saved?.startDate ?? null) !== command.startDate || (saved?.dueDate ?? null) !== command.dueDate,
    };
  }
  if (command.type === "field.set") {
    const field = tx
      .select({ value: cardFields.value })
      .from(cardFields)
      .where(and(eq(cardFields.cardId, cardId), eq(cardFields.fieldId, command.fieldId)))
      .get();
    return { valueChanged: (field?.value ?? null) !== command.value };
  }
}

function applyCardCommand(tx: DbTransaction, address: CardAddress, actor: Actor, cmd: CardCommand, at: string) {
  const { cardId, boardId } = address;
  switch (cmd.type) {
    case "description.set":
    case "description.block.replace": {
      try {
        if (cmd.type === "description.set") {
          writeProfile(tx, cardId, { description: cmd.value && publishDescription(cmd.value) });
        } else {
          const current = profile(tx, cardId)?.description;
          if (!current) throw new DescriptionError("This card has no description blocks.");
          writeProfile(tx, cardId, { description: replaceDescriptionBlock(current, cmd.index, cmd.value) });
        }
      } catch (error) {
        if (error instanceof DescriptionError) throw new DomainError(422, "DESCRIPTION_UNSUPPORTED", error.message);
        throw error;
      }
      return;
    }
    case "dates.set": {
      if (cmd.startDate && cmd.dueDate && cmd.startDate > cmd.dueDate) {
        throw new DomainError(400, "INVALID_CARD_DATES", "Start date must be on or before the due date.");
      }
      writeProfile(tx, cardId, { startDate: cmd.startDate, dueDate: cmd.dueDate });
      return;
    }
    case "cover.set": {
      if (
        cmd.value?.kind === "image" &&
        requireAttachment(tx, cardId, cmd.value.attachmentId, true).preview !== "image"
      ) {
        throw new DomainError(400, "INVALID_COVER", "The cover attachment must be an image.");
      }
      writeProfile(tx, cardId, { cover: cmd.value });
      return;
    }
    case "label.set": {
      const label = requireDefinition(tx, boardId, cmd.labelId, "label");
      if (cmd.selected) {
        if (label.archivedAt) throw new DomainError(409, "CARD_RESOURCE_ARCHIVED", "Restore the label first.");
        tx.insert(cardLabels).values({ cardId, labelId: label.id }).onConflictDoNothing().run();
      } else {
        tx.delete(cardLabels)
          .where(and(eq(cardLabels.cardId, cardId), eq(cardLabels.labelId, label.id)))
          .run();
      }
      return label.id;
    }
    case "field.set": {
      const field = requireDefinition(tx, boardId, cmd.fieldId, "field");
      const value = cmd.value;
      if (value === null) {
        tx.delete(cardFields)
          .where(and(eq(cardFields.cardId, cardId), eq(cardFields.fieldId, field.id)))
          .run();
      } else {
        if (field.archivedAt) throw new DomainError(409, "CARD_RESOURCE_ARCHIVED", "Restore the field first.");
        if (!acceptsField(field.definition, value))
          throw new DomainError(400, "INVALID_FIELD_VALUE", "The value does not match the field type.");
        tx.insert(cardFields)
          .values({ cardId, fieldId: field.id, value })
          .onConflictDoUpdate({ target: [cardFields.cardId, cardFields.fieldId], set: { value } })
          .run();
      }
      return field.id;
    }
    case "checklist.create":
    case "checklist.edit":
    case "checklist.archive":
    case "checklistItem.create":
    case "checklistItem.edit":
    case "checklistItem.archive":
    case "checklistItem.move":
      return applyChecklist(tx, cardId, actor.id, cmd, at);
    case "comment.create":
    case "comment.edit":
    case "comment.archive":
      return applyComment(tx, cardId, actor, cmd, at);
    case "dependency.create":
    case "dependency.archive":
      return applyDependency(tx, address, cmd, at);
    case "artifact.set":
      setCardArtifact(tx, address.workspaceId, cardId, cmd.artifactId, cmd.selected);
      return cmd.artifactId;
    case "attachment.archive": {
      const attachment = requireAttachment(tx, cardId, cmd.attachmentId);
      tx.update(cardAttachments)
        .set({ archivedAt: cmd.archived ? at : null })
        .where(eq(cardAttachments.id, attachment.id))
        .run();
      const cover = profile(tx, cardId)?.cover;
      if (cmd.archived && cover?.kind === "image" && cover.attachmentId === attachment.id) {
        writeProfile(tx, cardId, { cover: null });
      }
      return attachment.id;
    }
  }
}

function readChecklists(tx: DbTransaction, cardId: string) {
  const checklists = tx
    .select()
    .from(cardChecklists)
    .where(eq(cardChecklists.cardId, cardId))
    .orderBy(asc(cardChecklists.createdAt), asc(cardChecklists.id))
    .all();
  const items = group(
    tx
      .select({ item: checklistItems })
      .from(checklistItems)
      .innerJoin(cardChecklists, eq(checklistItems.checklistId, cardChecklists.id))
      .where(eq(cardChecklists.cardId, cardId))
      .orderBy(asc(checklistItems.rank), asc(checklistItems.id))
      .all()
      .map(({ item }) => item),
    (item) => item.checklistId,
  );
  return checklists.map((list) => ({ ...list, items: items.get(list.id) ?? [] }));
}

export function readComments(tx: DbTransaction, cardId: string, commentId?: string) {
  const scope = and(eq(cardComments.cardId, cardId), commentId ? eq(cardComments.id, commentId) : undefined);
  const comments = tx
    .select({ comment: cardComments, actorName: actors.name })
    .from(cardComments)
    .innerJoin(actors, eq(cardComments.actorId, actors.id))
    .where(scope)
    .orderBy(asc(cardComments.createdAt), asc(cardComments.id))
    .all();
  const mentions = group(
    tx
      .select({ commentId: commentMentions.commentId, actorId: commentMentions.actorId, name: actors.name })
      .from(commentMentions)
      .innerJoin(cardComments, eq(cardComments.id, commentMentions.commentId))
      .innerJoin(actors, eq(commentMentions.actorId, actors.id))
      .where(scope)
      .orderBy(asc(commentMentions.actorId))
      .all(),
    (item) => item.commentId,
  );
  return comments.map(({ comment, actorName }) => ({
    ...comment,
    actorName,
    mentionIds: (mentions.get(comment.id) ?? []).map(({ actorId }) => actorId),
    mentions: (mentions.get(comment.id) ?? []).map(({ actorId, name }) => ({ id: actorId, name })),
  }));
}

export class CardDetailService {
  constructor(private readonly db: AgentTraceDb) {}

  get(address: CardAddress) {
    return cardDetailsSchema.parse(this.project(address, { view: "full" }));
  }

  project(address: CardAddress, { include, view = "compact" }: CardProjectionQuery) {
    const selected = new Set(view === "full" ? cardExpansionSchema.options : include?.split(","));
    return this.db.transaction((tx) => {
      const { cardId } = address;
      const card = requireCard(tx, address);
      const description = selected.has("description");
      const content = description ? profile(tx, cardId) : undefined;
      const settings = description
        ? content
        : tx
            .select({ startDate: cardProfiles.startDate, dueDate: cardProfiles.dueDate, cover: cardProfiles.cover })
            .from(cardProfiles)
            .where(eq(cardProfiles.cardId, cardId))
            .get();
      const result: CardProjection = {
        card,
        startDate: settings?.startDate ?? null,
        dueDate: settings?.dueDate ?? null,
        cover: settings?.cover ?? null,
      };
      if (description) {
        const stored = content?.description;
        result.description = stored ? { ...stored, markdown: descriptionMarkdown(stored) } : null;
      }
      if (selected.has("labels")) {
        result.labelIds = tx
          .select({ id: cardLabels.labelId })
          .from(cardLabels)
          .where(eq(cardLabels.cardId, cardId))
          .all()
          .map(({ id }) => id);
      }
      if (selected.has("fields")) {
        result.fields = Object.fromEntries(
          tx
            .select({ id: cardFields.fieldId, value: cardFields.value })
            .from(cardFields)
            .where(eq(cardFields.cardId, cardId))
            .all()
            .map(({ id, value }) => [id, value]),
        );
      }
      if (selected.has("checklists")) result.checklists = readChecklists(tx, cardId);
      if (selected.has("comments")) result.comments = readComments(tx, cardId);
      if (selected.has("dependencies")) {
        result.dependencies = tx
          .select({ dependency: cardDependencies, targetTitle: kanbanItems.title })
          .from(cardDependencies)
          .innerJoin(kanbanItems, eq(cardDependencies.targetId, kanbanItems.id))
          .where(eq(cardDependencies.cardId, cardId))
          .orderBy(asc(cardDependencies.createdAt), asc(cardDependencies.id))
          .all()
          .map(({ dependency, targetTitle }) => ({ ...dependency, targetTitle }));
      }
      if (selected.has("artifacts")) {
        result.artifacts = tx
          .select({ id: artifacts.id, title: artifacts.title })
          .from(cardArtifacts)
          .innerJoin(artifacts, eq(artifacts.id, cardArtifacts.artifactId))
          .where(eq(cardArtifacts.cardId, cardId))
          .orderBy(asc(artifacts.createdAt), asc(artifacts.id))
          .all()
          .map((row) => ({ ...row, kind: "artifact", archived: false }));
      }
      if (selected.has("attachments")) {
        result.attachments = tx
          .select()
          .from(cardAttachments)
          .where(eq(cardAttachments.cardId, cardId))
          .orderBy(asc(cardAttachments.createdAt), asc(cardAttachments.id))
          .all();
      }
      return result;
    });
  }

  activity(address: CardAddress, before: number | undefined, limit: number) {
    requireCard(this.db, address);
    const rows = this.db
      .select({
        eventId: events.eventId,
        actorName: actors.name,
        type: events.type,
        occurredAt: events.occurredAt,
        sequence: events.sequence,
      })
      .from(events)
      .innerJoin(actors, eq(events.actorId, actors.id))
      .where(
        and(
          eq(events.workspaceId, address.workspaceId),
          eq(events.entityId, address.cardId),
          before === undefined ? undefined : lt(events.sequence, before),
        ),
      )
      .orderBy(desc(events.sequence))
      .limit(limit + 1)
      .all();
    return {
      items: rows
        .slice(0, limit)
        .map(({ eventId, actorName, type, occurredAt }) => ({ eventId, actorName, type, occurredAt })),
      nextCursor: rows.length > limit ? rows[limit - 1]!.sequence : null,
    };
  }

  command(actor: Actor, address: CardAddress, revision: number, command: CardCommand, key?: string) {
    return this.db.transaction(
      (tx) => {
        requireCard(tx, address);
        return createOnce(
          tx,
          { actorId: actor.id, scope: `card-details:${address.cardId}`, key, input: { revision, command } },
          (value) => cardSchema.parse(value),
          () => {
            const card = requireCard(tx, address, true);
            checkRevision(card, revision);
            const changes = commandChanges(tx, address.cardId, command);
            const childId = applyCardCommand(tx, address, actor, command, new Date().toISOString());
            return reviseCard(tx, address, actor.id, revision, `card.${command.type}`, childId, changes);
          },
        );
      },
      { behavior: "immediate" },
    );
  }
}
