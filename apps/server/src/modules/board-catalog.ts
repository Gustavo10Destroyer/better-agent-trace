import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { catalogEntrySchema } from "@agent-trace/contracts";
import type { BoardAddress, CatalogInput, FieldValue } from "@agent-trace/contracts";
import type { AgentTraceDb } from "../infra/database.js";
import { boardCatalog, cardFields } from "../infra/schema.js";
import type { CardConnection } from "./card-scope.js";
import { requireBoard } from "./card-scope.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { createOnce } from "./idempotency.js";

export function requireDefinition(db: CardConnection, boardId: string, id: string, kind?: CatalogInput["kind"]) {
  const row = db
    .select()
    .from(boardCatalog)
    .where(and(eq(boardCatalog.boardId, boardId), eq(boardCatalog.id, id)))
    .get();
  if (!row || (kind && row.definition.kind !== kind)) {
    throw new DomainError(404, "CATALOG_ITEM_NOT_FOUND", "The board definition was not found.");
  }
  return row;
}

function checkDefinition(input: CatalogInput) {
  if (input.kind !== "field") return;
  if (
    input.fieldType === "select"
      ? !input.options.length || new Set(input.options).size !== input.options.length
      : input.options.length > 0
  ) {
    throw new DomainError(400, "INVALID_FIELD_OPTIONS", "Select fields require distinct options.");
  }
}

export function acceptsField(definition: CatalogInput, value: FieldValue) {
  if (definition.kind !== "field") return false;
  switch (definition.fieldType) {
    case "text":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "checkbox":
      return typeof value === "boolean";
    case "select":
      return typeof value === "string" && definition.options.includes(value);
    case "date": {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(value);
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    }
  }
}

export class BoardCatalog {
  constructor(private readonly db: AgentTraceDb) {}

  list(address: BoardAddress) {
    requireBoard(this.db, address);
    return this.db
      .select()
      .from(boardCatalog)
      .where(eq(boardCatalog.boardId, address.boardId))
      .orderBy(asc(boardCatalog.createdAt), asc(boardCatalog.id))
      .all();
  }

  get(address: BoardAddress, id: string) {
    requireBoard(this.db, address);
    return requireDefinition(this.db, address.boardId, id);
  }

  create(actorId: string, address: BoardAddress, definition: CatalogInput, key?: string) {
    checkDefinition(definition);
    return this.db.transaction(
      (tx) =>
        createOnce(
          tx,
          { actorId, scope: `catalog:${address.boardId}`, key, input: definition },
          (value) => catalogEntrySchema.parse(value),
          () => {
            requireBoard(tx, address, true);
            const at = new Date().toISOString();
            const item = tx
              .insert(boardCatalog)
              .values({ id: randomUUID(), boardId: address.boardId, definition, createdAt: at })
              .returning()
              .get();
            appendEvent(tx, {
              workspaceId: address.workspaceId,
              actorId,
              entityId: item.id,
              occurredAt: at,
              type: "board.catalog_created",
              payload: { boardId: address.boardId, kind: definition.kind },
            });
            return catalogEntrySchema.parse(item);
          },
        ),
      { behavior: "immediate" },
    );
  }

  update(
    actorId: string,
    address: BoardAddress,
    id: string,
    revision: number,
    changes: { definition: CatalogInput } | { archived: boolean },
  ) {
    return this.db.transaction(
      (tx) => {
        requireBoard(tx, address, true);
        const item = requireDefinition(tx, address.boardId, id);
        checkRevision(item, revision);
        const at = new Date().toISOString();
        let values: Partial<Pick<typeof item, "definition" | "archivedAt">>;
        if ("definition" in changes) {
          if (item.archivedAt || item.definition.kind !== changes.definition.kind) {
            throw new DomainError(
              409,
              "CATALOG_ITEM_CONFLICT",
              "This definition cannot be edited in its current state.",
            );
          }
          const definition = changes.definition;
          checkDefinition(definition);
          if (definition.kind === "field") {
            const valuesInUse = tx
              .select({ value: cardFields.value })
              .from(cardFields)
              .where(eq(cardFields.fieldId, id))
              .all();
            if (valuesInUse.some(({ value }) => !acceptsField(definition, value))) {
              throw new DomainError(409, "FIELD_VALUES_IN_USE", "This change would invalidate existing card values.");
            }
          }
          values = { definition };
        } else {
          values = { archivedAt: changes.archived ? at : null };
        }
        const changed = tx
          .update(boardCatalog)
          .set({ ...values, revision: revision + 1 })
          .where(eq(boardCatalog.id, id))
          .returning()
          .get();
        appendEvent(tx, {
          workspaceId: address.workspaceId,
          actorId,
          entityId: id,
          occurredAt: at,
          type: "board.catalog_updated",
          payload: { boardId: address.boardId, kind: changed.definition.kind, revision: changed.revision },
        });
        return changed;
      },
      { behavior: "immediate" },
    );
  }
}
