import { randomUUID } from "node:crypto";
import { and, asc, eq, getTableColumns, gt, inArray, isNull, lte, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { actorSchema } from "@agent-trace/contracts";
import type {
  Actor,
  AutomationAction,
  AutomationCondition,
  AutomationTrigger,
  BoardAddress,
  KanbanCard,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import {
  actors,
  automationRules,
  automationRuns,
  cardFields,
  cardLabels,
  cardProfiles,
  events,
  kanbanItems,
  workspaces,
} from "../infra/schema.js";
import type { CardDetailService } from "./card-details.js";
import { requireCard } from "./card-scope.js";
import { DomainError } from "./errors.js";
import { appendEvent, latestSequence } from "./events.js";
import type { Kanban } from "./kanban.js";

type Rule = typeof automationRules.$inferSelect;
type Trigger = Exclude<AutomationTrigger, { type: "due" }>;
type Source = { cardId: string; title: string; key: string };
type Outcome = { status: "applied" | "skipped" | "failed"; reason: string | null };
const lane = alias(kanbanItems, "automation_lane");
const batchSize = 25;
const jobName = "Automação";

function systemActor(tx: DbTransaction, at: string) {
  const current = tx
    .select()
    .from(actors)
    .where(and(eq(actors.type, "system"), eq(actors.name, jobName)))
    .get();
  return actorSchema.parse(
    current ??
      tx
        .insert(actors)
        .values({
          id: randomUUID(),
          type: "system",
          name: jobName,
          createdAt: at,
          updatedAt: at,
        })
        .returning()
        .get(),
  );
}

function sourceEvents(tx: DbTransaction, rule: Rule, trigger: Trigger) {
  const types: Record<Trigger["type"], string> = {
    card_created: "card.created",
    card_moved: "card.moved",
    completion_changed: "card.completion_changed",
    field_changed: "card.field.set",
    dates_changed: "card.dates.set",
  };
  return tx
    .select({
      key: events.eventId,
      cardId: events.entityId,
      sequence: events.sequence,
      title: kanbanItems.title,
    })
    .from(events)
    .innerJoin(actors, eq(actors.id, events.actorId))
    .innerJoin(kanbanItems, eq(kanbanItems.id, events.entityId))
    .where(
      and(
        eq(events.workspaceId, rule.workspaceId),
        gt(events.sequence, rule.afterSequence),
        trigger.type === "card_created"
          ? inArray(events.type, [types.card_created, "card.duplicated", "card.templated"])
          : eq(events.type, types[trigger.type]),
        ne(actors.type, "system"),
        sql`json_extract(${events.payload}, '$.boardId') = ${rule.boardId}`,
        trigger.type === "card_moved" && trigger.listId
          ? sql`json_extract(${events.payload}, '$.parentId') = ${trigger.listId}
              AND json_extract(${events.payload}, '$.fromParentId') <> ${trigger.listId}`
          : undefined,
        trigger.type === "completion_changed"
          ? sql`json_extract(${events.payload}, '$.completed') = ${trigger.completed ? 1 : 0}`
          : undefined,
        trigger.type === "field_changed"
          ? sql`json_extract(${events.payload}, '$.childId') = ${trigger.fieldId}`
          : undefined,
        trigger.type === "field_changed" || trigger.type === "dates_changed"
          ? sql`coalesce(json_extract(${events.payload}, '$.valueChanged'), 1) <> 0`
          : undefined,
      ),
    )
    .orderBy(asc(events.sequence))
    .limit(batchSize)
    .all();
}

function dueCards(tx: DbTransaction, rule: Rule, today: string): Source[] {
  const key = sql<string>`'due:' || ${cardProfiles.dueDate}`;
  const alreadyRan = tx
    .select({ id: automationRuns.id })
    .from(automationRuns)
    .where(
      and(
        eq(automationRuns.ruleId, rule.id),
        eq(automationRuns.cardId, kanbanItems.id),
        eq(automationRuns.source, key),
      ),
    );
  return tx
    .select({ key, cardId: kanbanItems.id, title: kanbanItems.title })
    .from(cardProfiles)
    .innerJoin(kanbanItems, eq(kanbanItems.id, cardProfiles.cardId))
    .innerJoin(lane, eq(lane.id, kanbanItems.parentId))
    .where(
      and(
        eq(lane.parentId, rule.boardId),
        isNull(lane.archivedAt),
        isNull(kanbanItems.archivedAt),
        lte(cardProfiles.dueDate, today),
        notExists(alreadyRan),
      ),
    )
    .orderBy(asc(cardProfiles.dueDate), asc(kanbanItems.id))
    .limit(batchSize)
    .all();
}

function hasLabel(tx: DbTransaction, cardId: string, labelId: string) {
  return Boolean(
    tx
      .select({ id: cardLabels.labelId })
      .from(cardLabels)
      .where(and(eq(cardLabels.cardId, cardId), eq(cardLabels.labelId, labelId)))
      .get(),
  );
}

function fieldValue(tx: DbTransaction, cardId: string, fieldId: string) {
  return (
    tx
      .select({ value: cardFields.value })
      .from(cardFields)
      .where(and(eq(cardFields.cardId, cardId), eq(cardFields.fieldId, fieldId)))
      .get()?.value ?? null
  );
}

function matches(tx: DbTransaction, card: KanbanCard, condition: AutomationCondition) {
  switch (condition.type) {
    case "list":
      return condition.listId === card.parentId;
    case "complete":
      return condition.completed === card.completed;
    case "label":
      return hasLabel(tx, card.id, condition.labelId) === condition.selected;
    case "field":
      return fieldValue(tx, card.id, condition.fieldId) === condition.value;
  }
}

export class AutomationRunner {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly kanban: Kanban,
    private readonly details: CardDetailService,
  ) {}

  tick(now = new Date()) {
    const at = now.toISOString();
    const active = this.db
      .select({ id: automationRules.id })
      .from(automationRules)
      .innerJoin(kanbanItems, eq(kanbanItems.id, automationRules.boardId))
      .innerJoin(workspaces, eq(workspaces.id, automationRules.workspaceId))
      .where(
        and(
          eq(automationRules.enabled, true),
          isNull(automationRules.archivedAt),
          isNull(kanbanItems.archivedAt),
          isNull(workspaces.archivedAt),
        ),
      )
      .orderBy(asc(automationRules.createdAt), asc(automationRules.id))
      .all();
    for (const { id } of active) {
      this.db.transaction(
        (tx) => {
          const rule = tx
            .select(getTableColumns(automationRules))
            .from(automationRules)
            .innerJoin(kanbanItems, eq(kanbanItems.id, automationRules.boardId))
            .innerJoin(workspaces, eq(workspaces.id, automationRules.workspaceId))
            .where(
              and(
                eq(automationRules.id, id),
                eq(automationRules.enabled, true),
                isNull(automationRules.archivedAt),
                isNull(kanbanItems.archivedAt),
                isNull(workspaces.archivedAt),
              ),
            )
            .get();
          if (!rule) return;
          const { trigger } = rule.definition;
          if (trigger.type === "due") {
            this.process(tx, rule, dueCards(tx, rule, at.slice(0, 10)), at);
            return;
          }
          const through = latestSequence(tx, rule.workspaceId);
          if (through <= rule.afterSequence) return;
          const sources = sourceEvents(tx, rule, trigger);
          this.process(tx, rule, sources, at);
          const afterSequence = sources.length < batchSize ? through : sources.at(-1)!.sequence;
          tx.update(automationRules).set({ afterSequence }).where(eq(automationRules.id, rule.id)).run();
        },
        { behavior: "immediate" },
      );
    }
  }

  private process(tx: DbTransaction, rule: Rule, sources: Source[], at: string) {
    if (!sources.length) return;
    const actor = systemActor(tx, at);
    const { workspaceId, boardId } = rule;
    for (const source of sources) {
      const duplicate = tx
        .select({ id: automationRuns.id })
        .from(automationRuns)
        .where(
          and(
            eq(automationRuns.ruleId, rule.id),
            eq(automationRuns.cardId, source.cardId),
            eq(automationRuns.source, source.key),
          ),
        )
        .get();
      if (duplicate) continue;
      const outcome = this.execute(tx, rule, source.cardId, actor);
      const id = randomUUID();
      tx.insert(automationRuns)
        .values({
          id,
          ruleId: rule.id,
          ruleTitle: rule.title,
          cardId: source.cardId,
          cardTitle: source.title,
          source: source.key,
          ...outcome,
          sequence: latestSequence(tx, workspaceId) + 1,
          createdAt: at,
        })
        .run();
      appendEvent(tx, {
        workspaceId,
        actorId: actor.id,
        entityId: id,
        occurredAt: at,
        type: "automation.run",
        payload: { boardId, ruleId: rule.id, cardId: source.cardId, status: outcome.status },
      });
    }
  }

  private execute(tx: DbTransaction, rule: Rule, cardId: string, actor: Actor): Outcome {
    try {
      return tx.transaction((run) => {
        const address = { workspaceId: rule.workspaceId, boardId: rule.boardId };
        let card = requireCard(run, { ...address, cardId }, true);
        if (!rule.definition.conditions.every((condition) => matches(run, card, condition))) {
          return { status: "skipped", reason: "CONDITIONS_UNMET" };
        }
        for (const action of rule.definition.actions) {
          this.apply(run, actor, address, card, action);
          card = requireCard(run, { ...address, cardId });
        }
        return { status: "applied", reason: null };
      });
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      return { status: "failed", reason: error.code };
    }
  }

  private apply(tx: DbTransaction, actor: Actor, address: BoardAddress, card: KanbanCard, action: AutomationAction) {
    const scope = { ...address, kind: "card", listId: card.parentId } as const;
    const cardAddress = { ...address, cardId: card.id };
    switch (action.type) {
      case "move":
        if (card.parentId !== action.listId)
          this.kanban.move(actor.id, scope, card.id, card.revision, null, action.listId);
        return;
      case "complete":
        this.kanban.complete(actor.id, scope, card.id, card.revision, action.completed);
        return;
      case "archive":
        this.kanban.archive(actor.id, scope, card.id, card.revision, true);
        return;
      case "label":
        if (hasLabel(tx, card.id, action.labelId) !== action.selected)
          this.details.command(actor, cardAddress, card.revision, { ...action, type: "label.set" });
        return;
      case "field":
        if (fieldValue(tx, card.id, action.fieldId) !== action.value)
          this.details.command(actor, cardAddress, card.revision, { ...action, type: "field.set" });
        return;
    }
  }
}
