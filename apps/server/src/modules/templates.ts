import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { boardSchema, cardSchema, kanbanItemSchema, listSchema, templateSchema } from "@agent-trace/contracts";
import type {
  AutomationDefinition,
  BoardAddress,
  CreateTemplate,
  TemplatePageQuery,
  UseTemplate,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { automationRules, boardCatalog, kanbanItems, templates } from "../infra/schema.js";
import { insertAutomationRule, validateAutomationDefinition } from "./automation-rules.js";
import { attachmentLink, captureCardContent, materializeCardContent } from "./card-copy.js";
import { requireBoard, requireCard } from "./card-scope.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import { reserveRank } from "./kanban.js";
import { cursorPage } from "./pages.js";
import { getWorkspace } from "./workspaces.js";

type Item = typeof kanbanItems.$inferSelect;
type Definition = typeof boardCatalog.$inferSelect;
type Card = { id: string; title: string; completed: boolean; content: ReturnType<typeof captureCardContent> };
type Lane = { id: string; title: string; cards: Card[] };
type RuleSnapshot = { title: string; definition: AutomationDefinition };
type BoardSnapshot = { kind: "board"; boardId: string; catalog: Definition[]; lanes: Lane[]; rules?: RuleSnapshot[] };
type CardSnapshot = { kind: "card"; boardId: string; catalog: Definition[]; card: Card };
type Snapshot = BoardSnapshot | CardSnapshot;
const templateSummary = {
  id: templates.id,
  workspaceId: templates.workspaceId,
  actorId: templates.actorId,
  kind: templates.kind,
  title: templates.title,
  version: templates.version,
  revision: templates.revision,
  createdAt: templates.createdAt,
  archivedAt: templates.archivedAt,
};

function activeChildren(tx: DbTransaction, parentId: string, kind: "list" | "card") {
  return tx
    .select()
    .from(kanbanItems)
    .where(and(eq(kanbanItems.parentId, parentId), eq(kanbanItems.kind, kind), isNull(kanbanItems.archivedAt)))
    .orderBy(asc(kanbanItems.rank), asc(kanbanItems.id))
    .all();
}

function requireLane(tx: DbTransaction, address: BoardAddress, id: string) {
  requireBoard(tx, address, true);
  const lane = tx
    .select()
    .from(kanbanItems)
    .where(and(eq(kanbanItems.id, id), eq(kanbanItems.parentId, address.boardId), eq(kanbanItems.kind, "list")))
    .get();
  if (!lane) throw new DomainError(404, "KANBAN_ITEM_NOT_FOUND", "List not found in this board.");
  if (lane.archivedAt) throw new DomainError(409, "KANBAN_ITEM_ARCHIVED", "Restore the list first.");
  return lane;
}

function activeCatalog(tx: DbTransaction, boardId: string) {
  return tx
    .select()
    .from(boardCatalog)
    .where(and(eq(boardCatalog.boardId, boardId), isNull(boardCatalog.archivedAt)))
    .orderBy(asc(boardCatalog.createdAt), asc(boardCatalog.id))
    .all();
}

function snapshotCard(tx: DbTransaction, { id, title, completed }: Pick<Item, "id" | "title" | "completed">): Card {
  return { id, title, completed, content: captureCardContent(tx, id) };
}

function snapshotLane(tx: DbTransaction, lane: Item): Lane {
  return {
    id: lane.id,
    title: lane.title,
    cards: activeChildren(tx, lane.id, "card").map((row) => snapshotCard(tx, row)),
  };
}

function snapshotRules(tx: DbTransaction, boardId: string) {
  return tx
    .select({ title: automationRules.title, definition: automationRules.definition })
    .from(automationRules)
    .where(and(eq(automationRules.boardId, boardId), isNull(automationRules.archivedAt)))
    .orderBy(asc(automationRules.createdAt), asc(automationRules.id))
    .all()
    .filter(({ definition }) => {
      try {
        validateAutomationDefinition(tx, boardId, definition);
        return true;
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        return false;
      }
    });
}

function captureBoard(tx: DbTransaction, boardId: string): BoardSnapshot {
  return {
    kind: "board",
    boardId,
    catalog: activeCatalog(tx, boardId),
    lanes: activeChildren(tx, boardId, "list").map((row) => snapshotLane(tx, row)),
    rules: snapshotRules(tx, boardId),
  };
}

function capture(tx: DbTransaction, workspaceId: string, { source, revision }: CreateTemplate): Snapshot {
  const address = { workspaceId, boardId: source.boardId };
  if (source.kind === "board") {
    checkRevision(requireBoard(tx, address, true), revision);
    return captureBoard(tx, source.boardId);
  }
  const item = requireCard(tx, { ...address, cardId: source.cardId }, true);
  checkRevision(item, revision);
  const card = snapshotCard(tx, item);
  const used = new Set([
    ...card.content.labels.map(({ labelId }) => labelId),
    ...card.content.fields.map(({ fieldId }) => fieldId),
  ]);
  return {
    kind: "card",
    boardId: source.boardId,
    catalog: activeCatalog(tx, source.boardId).filter(({ id }) => used.has(id)),
    card,
  };
}

function insertItem(
  tx: DbTransaction,
  workspaceId: string,
  kind: Item["kind"],
  parentId: string | null,
  title: string,
  at: string,
  { rank, completed = false }: { rank?: number; completed?: boolean } = {},
) {
  const collection = { kind, workspaceId, parentId };
  return tx
    .insert(kanbanItems)
    .values({
      ...collection,
      id: randomUUID(),
      parentKind: kind === "card" ? "list" : kind === "list" ? "board" : null,
      title,
      rank: rank ?? reserveRank(tx, collection, null),
      completed,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
}

function mapCatalog(tx: DbTransaction, boardId: string, catalog: Definition[], at: string, reuse = false) {
  const existing = reuse ? activeCatalog(tx, boardId) : [];
  const ids = new Map<string, string>();
  const claimed = new Set<string>();
  for (const entry of catalog) {
    const definition = JSON.stringify(entry.definition);
    const matching = existing.filter((row) => !claimed.has(row.id) && JSON.stringify(row.definition) === definition);
    const id = (matching.find((row) => row.id === entry.id) ?? matching[0])?.id;
    if (id) {
      claimed.add(id);
      ids.set(entry.id, id);
      continue;
    }
    const next = randomUUID();
    tx.insert(boardCatalog).values({ id: next, boardId, definition: entry.definition, createdAt: at }).run();
    ids.set(entry.id, next);
  }
  return ids;
}

function installContent(
  tx: DbTransaction,
  address: BoardAddress,
  originalBoardId: string,
  card: Card,
  id: string,
  actorId: string,
  at: string,
  options: NonNullable<Parameters<typeof materializeCardContent>[5]>,
) {
  const root = `/api/v1/workspaces/${address.workspaceId}/boards/`;
  materializeCardContent(tx, card.content, id, actorId, at, {
    ...options,
    attachmentUrl: attachmentLink(
      `${root}${originalBoardId}/cards/${card.id}/attachments/`,
      `${root}${address.boardId}/cards/${id}/attachments/`,
    ),
  });
}

function activeCardIds(tx: DbTransaction, boardId: string) {
  return new Set(
    activeChildren(tx, boardId, "list").flatMap((lane) => activeChildren(tx, lane.id, "card").map(({ id }) => id)),
  );
}

function installLanes(
  tx: DbTransaction,
  address: BoardAddress,
  originalBoardId: string,
  lanes: { id: string; cards: Card[] }[],
  actorId: string,
  at: string,
  options: { catalog?: Map<string, string>; externalTargets?: Set<string>; resetProgress: boolean },
) {
  const created = new Map<string, string>();
  const pairs = lanes.flatMap((lane) =>
    lane.cards.map((card, index) => {
      const item = insertItem(tx, address.workspaceId, "card", lane.id, card.title, at, {
        rank: (index + 1) * 1024,
        completed: !options.resetProgress && card.completed,
      });
      created.set(card.id, item.id);
      return { card, id: item.id };
    }),
  );
  for (const { card, id } of pairs) {
    installContent(tx, address, originalBoardId, card, id, actorId, at, {
      ...(options.catalog ? { catalog: options.catalog } : {}),
      resetProgress: options.resetProgress,
      target: (targetId) => created.get(targetId) ?? (options.externalTargets?.has(targetId) ? targetId : undefined),
    });
  }
}

function installBoard(
  tx: DbTransaction,
  workspaceId: string,
  actorId: string,
  snapshot: BoardSnapshot,
  title: string,
  at: string,
  resetProgress: boolean,
) {
  const board = insertItem(tx, workspaceId, "board", null, title, at);
  const catalog = mapCatalog(tx, board.id, snapshot.catalog, at);
  const address = { workspaceId, boardId: board.id };
  const listIds = new Map<string, string>();
  const lanes = snapshot.lanes.map((lane, index) => {
    const { id } = insertItem(tx, workspaceId, "list", board.id, lane.title, at, { rank: (index + 1) * 1024 });
    listIds.set(lane.id, id);
    return { id, cards: lane.cards };
  });
  installLanes(tx, address, snapshot.boardId, lanes, actorId, at, {
    catalog,
    resetProgress,
  });
  function mapped(ids: ReadonlyMap<string, string>, id: string) {
    const next = ids.get(id);
    if (!next)
      throw new DomainError(409, "TEMPLATE_REFERENCE_MISSING", "The saved rule references an unavailable item.");
    return next;
  }
  function remap<T>(value: T): T {
    if (typeof value !== "object" || value === null) return value;
    if ("listId" in value && typeof value.listId === "string")
      return { ...value, listId: mapped(listIds, value.listId) };
    if ("labelId" in value && typeof value.labelId === "string")
      return { ...value, labelId: mapped(catalog, value.labelId) };
    if ("fieldId" in value && typeof value.fieldId === "string")
      return { ...value, fieldId: mapped(catalog, value.fieldId) };
    return value;
  }
  for (const rule of snapshot.rules ?? []) {
    const { trigger, conditions, actions } = rule.definition;
    insertAutomationRule(
      tx,
      actorId,
      address,
      {
        title: rule.title,
        enabled: false,
        definition: { trigger: remap(trigger), conditions: conditions.map(remap), actions: actions.map(remap) },
      },
      at,
    );
  }
  return board;
}

function findTemplate(db: AgentTraceDb | DbTransaction, workspaceId: string, id: string) {
  getWorkspace(db, workspaceId);
  const row = db
    .select()
    .from(templates)
    .where(and(eq(templates.workspaceId, workspaceId), eq(templates.id, id)))
    .get();
  if (!row) throw new DomainError(404, "TEMPLATE_NOT_FOUND", "Template not found in this workspace.");
  return row;
}

export class Templates {
  constructor(private readonly db: AgentTraceDb) {}

  list(workspaceId: string, { kind, cursor, limit = 25, status = "active" }: TemplatePageQuery) {
    getWorkspace(this.db, workspaceId);
    return cursorPage(
      this.db
        .select(templateSummary)
        .from(templates)
        .where(
          and(
            eq(templates.workspaceId, workspaceId),
            status === "archived" ? isNotNull(templates.archivedAt) : isNull(templates.archivedAt),
            kind ? eq(templates.kind, kind) : undefined,
            cursor ? gt(templates.id, cursor) : undefined,
          ),
        )
        .orderBy(asc(templates.id))
        .limit(limit + 1)
        .all(),
      limit,
    );
  }

  get(workspaceId: string, id: string) {
    return templateSchema.parse(findTemplate(this.db, workspaceId, id));
  }

  save(actorId: string, workspaceId: string, input: CreateTemplate, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(tx, { actorId, scope: `templates:${workspaceId}`, key, input }, templateSchema.parse, () => {
          getWorkspace(tx, workspaceId, true);
          const snapshot = capture(tx, workspaceId, input);
          const at = new Date().toISOString();
          const row = tx
            .insert(templates)
            .values({
              id: randomUUID(),
              workspaceId,
              actorId,
              kind: snapshot.kind,
              title: input.title,
              version: 1,
              snapshot,
              createdAt: at,
            })
            .returning()
            .get();
          appendEvent(tx, {
            workspaceId,
            actorId,
            entityId: row.id,
            occurredAt: at,
            type: "template.created",
            payload: { kind: row.kind },
          });
          return templateSchema.parse(row);
        }),
      { behavior: "immediate" },
    );
  }

  archive(actorId: string, workspaceId: string, id: string, revision: number, archived: boolean) {
    return this.db.transaction(
      (tx) => {
        getWorkspace(tx, workspaceId, true);
        const row = findTemplate(tx, workspaceId, id);
        checkRevision(row, revision);
        if (Boolean(row.archivedAt) === archived) return templateSchema.parse(row);
        const at = new Date().toISOString();
        const next = tx
          .update(templates)
          .set({ revision: revision + 1, archivedAt: archived ? at : null })
          .where(eq(templates.id, id))
          .returning()
          .get();
        appendEvent(tx, {
          workspaceId,
          actorId,
          entityId: id,
          occurredAt: at,
          type: archived ? "template.archived" : "template.restored",
          payload: { revision: next.revision },
        });
        return templateSchema.parse(next);
      },
      { behavior: "immediate" },
    );
  }

  apply(actorId: string, workspaceId: string, id: string, input: UseTemplate, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(
          tx,
          { actorId, scope: `template-use:${workspaceId}:${id}`, key, input },
          kanbanItemSchema.parse,
          () => {
            getWorkspace(tx, workspaceId, true);
            const template = findTemplate(tx, workspaceId, id);
            checkRevision(template, input.revision);
            if (template.archivedAt) throw new DomainError(409, "TEMPLATE_ARCHIVED", "Restore the template first.");
            const snapshot = template.snapshot as Snapshot;
            const at = new Date().toISOString();
            if (snapshot.kind === "board") {
              if (input.destination)
                throw new DomainError(400, "TEMPLATE_DESTINATION", "Board templates create a new board.");
              const board = installBoard(tx, workspaceId, actorId, snapshot, input.title, at, true);
              this.recordCopy(tx, actorId, board, board.id, "board.templated", id);
              return boardSchema.parse(board);
            }
            if (!input.destination)
              throw new DomainError(400, "TEMPLATE_DESTINATION", "Select a destination list for this card template.");
            const address = { workspaceId, ...input.destination };
            requireLane(tx, address, address.listId);
            const card = insertItem(tx, workspaceId, "card", address.listId, input.title, at);
            const catalog = mapCatalog(tx, address.boardId, snapshot.catalog, at, true);
            const sameBoard = address.boardId === snapshot.boardId;
            const targets = sameBoard ? activeCardIds(tx, address.boardId) : new Set<string>();
            installContent(tx, address, snapshot.boardId, snapshot.card, card.id, actorId, at, {
              catalog,
              resetProgress: true,
              target: (targetId) => (targets.has(targetId) ? targetId : undefined),
            });
            this.recordCopy(tx, actorId, card, address.boardId, "card.templated", id);
            return cardSchema.parse(card);
          },
        ),
      { behavior: "immediate" },
    );
  }

  duplicate(actorId: string, address: BoardAddress, revision: number, title: string, listId?: string, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(
          tx,
          {
            actorId,
            scope: `duplicate:${address.workspaceId}:${listId ?? address.boardId}`,
            key,
            input: { revision, title },
          },
          kanbanItemSchema.parse,
          () => {
            const at = new Date().toISOString();
            const { workspaceId, boardId } = address;
            if (!listId) {
              checkRevision(requireBoard(tx, address, true), revision);
              const snapshot = captureBoard(tx, boardId);
              const board = installBoard(tx, workspaceId, actorId, snapshot, title, at, false);
              this.recordCopy(tx, actorId, board, board.id, "board.duplicated", boardId);
              return boardSchema.parse(board);
            }
            const source = requireLane(tx, address, listId);
            checkRevision(source, revision);
            const snapshot = snapshotLane(tx, source);
            const targets = activeCardIds(tx, boardId);
            const list = insertItem(tx, workspaceId, "list", boardId, title, at);
            installLanes(tx, address, boardId, [{ id: list.id, cards: snapshot.cards }], actorId, at, {
              externalTargets: targets,
              resetProgress: false,
            });
            this.recordCopy(tx, actorId, list, boardId, "list.duplicated", listId);
            return listSchema.parse(list);
          },
        ),
      { behavior: "immediate" },
    );
  }

  private recordCopy(tx: DbTransaction, actorId: string, item: Item, boardId: string, type: string, sourceId: string) {
    appendEvent(tx, {
      workspaceId: item.workspaceId,
      actorId,
      entityId: item.id,
      occurredAt: item.createdAt,
      type,
      payload: { boardId, parentId: item.parentId, sourceId, revision: item.revision, title: item.title },
    });
  }
}
