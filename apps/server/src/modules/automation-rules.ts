import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, isNotNull, isNull, lt } from "drizzle-orm";
import { automationDefinitionSchema, automationSchema } from "@agent-trace/contracts";
import type {
  AutomationDefinition,
  AutomationPageQuery,
  AutomationRunQuery,
  BoardAddress,
  EditAutomation,
  NewAutomation,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { automationRules, automationRuns, kanbanItems } from "../infra/schema.js";
import { acceptsField, requireDefinition } from "./board-catalog.js";
import { requireBoard } from "./card-scope.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent, latestSequence } from "./events.js";
import { createOnce } from "./idempotency.js";
import { cursorPage } from "./pages.js";

type Connection = AgentTraceDb | DbTransaction;
type Rule = typeof automationRules.$inferSelect;

function requireRule(db: Connection, { workspaceId, boardId }: BoardAddress, id: string) {
  const rule = db
    .select()
    .from(automationRules)
    .where(
      and(
        eq(automationRules.workspaceId, workspaceId),
        eq(automationRules.boardId, boardId),
        eq(automationRules.id, id),
      ),
    )
    .get();
  if (!rule) throw new DomainError(404, "AUTOMATION_NOT_FOUND", "Automation rule not found in this board.");
  return rule;
}

export function validateAutomationDefinition(tx: DbTransaction, boardId: string, definition: AutomationDefinition) {
  function checkList(id: string) {
    const list = tx
      .select({ id: kanbanItems.id })
      .from(kanbanItems)
      .where(and(eq(kanbanItems.parentId, boardId), eq(kanbanItems.id, id), isNull(kanbanItems.archivedAt)))
      .get();
    if (!list)
      throw new DomainError(404, "AUTOMATION_LIST_NOT_FOUND", "An automation list is unavailable in this board.");
  }
  function checkCatalog(id: string, kind: "field" | "label") {
    const item = requireDefinition(tx, boardId, id, kind);
    if (item.archivedAt)
      throw new DomainError(409, "CARD_RESOURCE_ARCHIVED", "Restore the definition before using it.");
    return item.definition;
  }
  const { trigger, conditions, actions } = definition;
  if (trigger.type === "card_moved" && trigger.listId) checkList(trigger.listId);
  if (trigger.type === "field_changed") checkCatalog(trigger.fieldId, "field");
  if (actions.slice(0, -1).some((action) => action.type === "archive")) {
    throw new DomainError(400, "AUTOMATION_ARCHIVE_LAST", "Archiving must be the last action.");
  }
  for (const item of [...conditions, ...actions]) {
    if (item.type === "move" || item.type === "list") checkList(item.listId);
    if (item.type === "label") checkCatalog(item.labelId, "label");
    if (item.type === "field") {
      const field = checkCatalog(item.fieldId, "field");
      if (item.value !== null && !acceptsField(field, item.value))
        throw new DomainError(400, "INVALID_FIELD_VALUE", "The value does not match the custom field.");
    }
  }
}

function recordRule(tx: DbTransaction, rule: Rule, actorId: string, change: string) {
  appendEvent(tx, {
    workspaceId: rule.workspaceId,
    actorId,
    entityId: rule.id,
    type: `automation.rule_${change}`,
    occurredAt: rule.updatedAt,
    payload: { boardId: rule.boardId, revision: rule.revision },
  });
}

export function insertAutomationRule(
  tx: DbTransaction,
  actorId: string,
  address: BoardAddress,
  input: NewAutomation,
  at: string,
) {
  const definition = automationDefinitionSchema.parse(input.definition);
  validateAutomationDefinition(tx, address.boardId, definition);
  const created = tx
    .insert(automationRules)
    .values({
      ...address,
      id: randomUUID(),
      actorId,
      title: input.title,
      definition,
      enabled: input.enabled ?? true,
      afterSequence: latestSequence(tx, address.workspaceId),
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
  recordRule(tx, created, actorId, "created");
  return automationSchema.parse(created);
}

export class AutomationRules {
  constructor(private readonly db: AgentTraceDb) {}

  list(address: BoardAddress, { cursor, limit = 25, status = "active" }: AutomationPageQuery) {
    requireBoard(this.db, address);
    return cursorPage(
      this.db
        .select()
        .from(automationRules)
        .where(
          and(
            eq(automationRules.boardId, address.boardId),
            status === "active" ? isNull(automationRules.archivedAt) : isNotNull(automationRules.archivedAt),
            cursor ? gt(automationRules.id, cursor) : undefined,
          ),
        )
        .orderBy(asc(automationRules.id))
        .limit(limit + 1)
        .all()
        .map((row) => automationSchema.parse(row)),
      limit,
    );
  }

  get(address: BoardAddress, id: string) {
    requireBoard(this.db, address);
    return automationSchema.parse(requireRule(this.db, address, id));
  }

  save(actorId: string, address: BoardAddress, input: NewAutomation, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(tx, { actorId, scope: `automations:${address.boardId}`, key, input }, automationSchema.parse, () => {
          requireBoard(tx, address, true);
          return insertAutomationRule(tx, actorId, address, input, new Date().toISOString());
        }),
      { behavior: "immediate" },
    );
  }

  edit(actorId: string, address: BoardAddress, id: string, input: EditAutomation) {
    return this.update(
      actorId,
      address,
      id,
      input.revision,
      (tx, current) => {
        if (current.archivedAt)
          throw new DomainError(409, "AUTOMATION_ARCHIVED", "Restore the rule before editing it.");
        const definition = automationDefinitionSchema.parse(input.definition);
        if (input.enabled !== false || JSON.stringify(definition) !== JSON.stringify(current.definition))
          validateAutomationDefinition(tx, address.boardId, definition);
        return { title: input.title, definition, enabled: input.enabled ?? true };
      },
      "updated",
    );
  }

  archive(actorId: string, address: BoardAddress, id: string, revision: number, archived: boolean) {
    return this.update(
      actorId,
      address,
      id,
      revision,
      (_tx, current, at) =>
        Boolean(current.archivedAt) === archived ? null : { archivedAt: archived ? at : null, enabled: false },
      archived ? "archived" : "restored",
    );
  }

  private update(
    actorId: string,
    address: BoardAddress,
    id: string,
    revision: number,
    apply: (tx: DbTransaction, current: Rule, at: string) => Partial<Rule> | null,
    change: string,
  ) {
    return this.db.transaction(
      (tx) => {
        requireBoard(tx, address, true);
        const current = requireRule(tx, address, id);
        checkRevision(current, revision);
        const at = new Date().toISOString();
        const next = apply(tx, current, at);
        if (!next) return automationSchema.parse(current);
        const row = tx
          .update(automationRules)
          .set({
            ...next,
            revision: revision + 1,
            updatedAt: at,
            afterSequence: latestSequence(tx, address.workspaceId),
          })
          .where(eq(automationRules.id, id))
          .returning()
          .get();
        recordRule(tx, row, actorId, change);
        return automationSchema.parse(row);
      },
      { behavior: "immediate" },
    );
  }

  runs(address: BoardAddress, { ruleId, before, limit = 25 }: AutomationRunQuery) {
    requireBoard(this.db, address);
    if (ruleId) requireRule(this.db, address, ruleId);
    const runs = this.db
      .select({
        id: automationRuns.id,
        ruleId: automationRuns.ruleId,
        ruleTitle: automationRuns.ruleTitle,
        cardId: automationRuns.cardId,
        cardTitle: automationRuns.cardTitle,
        status: automationRuns.status,
        source: automationRuns.source,
        reason: automationRuns.reason,
        createdAt: automationRuns.createdAt,
        sequence: automationRuns.sequence,
      })
      .from(automationRuns)
      .innerJoin(automationRules, eq(automationRuns.ruleId, automationRules.id))
      .where(
        and(
          eq(automationRules.boardId, address.boardId),
          ruleId ? eq(automationRuns.ruleId, ruleId) : undefined,
          before ? lt(automationRuns.sequence, before) : undefined,
        ),
      )
      .orderBy(desc(automationRuns.sequence))
      .limit(limit + 1)
      .all();
    return { items: runs.slice(0, limit), nextCursor: runs.length > limit ? runs[limit - 1]!.sequence : null };
  }
}
