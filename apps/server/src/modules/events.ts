import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, lt, sql } from "drizzle-orm";
import type { Actor, AgentHistoryQuery, EventEnvelope, WorkspaceHistoryQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import {
  actors,
  artifacts,
  automationRules,
  checkpoints,
  events,
  kanbanItems,
  privateEvents,
  templates,
  traceEntries,
  workspaces,
} from "../infra/schema.js";
import { DomainError } from "./errors.js";
import { workspaceScope } from "./workspace-access.js";

type EventInput = Omit<EventEnvelope, "eventId" | "sequence" | "version" | "sessionId" | "actor"> & {
  sessionId?: string;
};
const eventHeader = {
  eventId: events.eventId,
  workspaceId: events.workspaceId,
  sequence: events.sequence,
  type: events.type,
  version: events.version,
  actorId: events.actorId,
  sessionId: events.sessionId,
  entityId: events.entityId,
  occurredAt: events.occurredAt,
  actor: { id: actors.id, type: actors.type, name: actors.name, avatar: actors.avatar },
};

export function latestSequence(db: AgentTraceDb | DbTransaction, workspaceId: string) {
  const last = db
    .select({ sequence: events.sequence })
    .from(events)
    .where(eq(events.workspaceId, workspaceId))
    .orderBy(desc(events.sequence))
    .get();
  return last?.sequence ?? 0;
}

export function eventsAfter(db: AgentTraceDb | DbTransaction, workspaceId: string, sequence: number, limit: number) {
  return db
    .select({ ...eventHeader, payload: events.payload })
    .from(events)
    .innerJoin(actors, eq(actors.id, events.actorId))
    .where(and(eq(events.workspaceId, workspaceId), gt(events.sequence, sequence)))
    .orderBy(asc(events.sequence))
    .limit(limit)
    .all();
}

export function workspaceHistory(
  db: AgentTraceDb,
  workspaceId: string,
  { before, limit = 25, actorId, entityId, sessionId, type }: WorkspaceHistoryQuery,
) {
  const rows = db
    .select(eventHeader)
    .from(events)
    .innerJoin(actors, eq(events.actorId, actors.id))
    .where(
      and(
        eq(events.workspaceId, workspaceId),
        before === undefined ? undefined : lt(events.sequence, before),
        actorId ? eq(events.actorId, actorId) : undefined,
        entityId ? eq(events.entityId, entityId) : undefined,
        sessionId ? eq(events.sessionId, sessionId) : undefined,
        type ? eq(events.type, type) : undefined,
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(limit + 1)
    .all();
  return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1]!.sequence : null };
}

export function workspaceEvent(db: AgentTraceDb, workspaceId: string, id: string) {
  return db
    .select({ ...eventHeader, payload: events.payload })
    .from(events)
    .innerJoin(actors, eq(events.actorId, actors.id))
    .where(and(eq(events.workspaceId, workspaceId), eq(events.eventId, id)))
    .get();
}

export function agentHistory(db: AgentTraceDb, actor: Actor, { workspaceId, cursor, limit = 25 }: AgentHistoryQuery) {
  const scope = and(
    eq(actors.type, "agent"),
    workspaceScope(actor),
    workspaceId ? eq(workspaces.id, workspaceId) : undefined,
  );
  const position = cursor
    ? db
        .select({ occurredAt: events.occurredAt, workspaceId: events.workspaceId, sequence: events.sequence })
        .from(events)
        .innerJoin(actors, eq(actors.id, events.actorId))
        .innerJoin(workspaces, eq(workspaces.id, events.workspaceId))
        .where(and(scope, eq(events.eventId, cursor)))
        .get()
    : undefined;
  if (cursor && !position) throw new DomainError(400, "INVALID_CURSOR", "The page cursor is invalid.");

  const rows = db
    .select({
      ...eventHeader,
      workspaceName: workspaces.name,
      entityName: sql<string | null>`COALESCE(
        CASE WHEN json_type(${events.payload}, '$.title') = 'text' THEN json_extract(${events.payload}, '$.title') END,
        CASE WHEN ${events.entityId} = ${workspaces.id} THEN ${workspaces.name} END,
        ${kanbanItems.title}, ${traceEntries.title}, ${checkpoints.objective}, ${artifacts.title},
        ${templates.title}, ${automationRules.title}
      )`,
    })
    .from(events)
    .innerJoin(actors, eq(actors.id, events.actorId))
    .innerJoin(workspaces, eq(workspaces.id, events.workspaceId))
    .leftJoin(kanbanItems, and(eq(kanbanItems.id, events.entityId), eq(kanbanItems.workspaceId, events.workspaceId)))
    .leftJoin(traceEntries, and(eq(traceEntries.id, events.entityId), eq(traceEntries.workspaceId, events.workspaceId)))
    .leftJoin(checkpoints, and(eq(checkpoints.id, events.entityId), eq(checkpoints.workspaceId, events.workspaceId)))
    .leftJoin(artifacts, and(eq(artifacts.id, events.entityId), eq(artifacts.workspaceId, events.workspaceId)))
    .leftJoin(templates, and(eq(templates.id, events.entityId), eq(templates.workspaceId, events.workspaceId)))
    .leftJoin(
      automationRules,
      and(eq(automationRules.id, events.entityId), eq(automationRules.workspaceId, events.workspaceId)),
    )
    .where(
      and(
        scope,
        position
          ? sql`(${events.occurredAt}, ${events.workspaceId}, ${events.sequence}) < (${position.occurredAt}, ${position.workspaceId}, ${position.sequence})`
          : undefined,
      ),
    )
    .orderBy(desc(events.occurredAt), desc(events.workspaceId), desc(events.sequence))
    .limit(limit + 1)
    .all();
  return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1]!.eventId : null };
}

export function appendEvent(tx: DbTransaction, event: EventInput) {
  tx.insert(events)
    .values({
      eventId: randomUUID(),
      sequence: latestSequence(tx, event.workspaceId) + 1,
      version: 1,
      sessionId: null,
      ...event,
    })
    .run();
}

type Store = AgentTraceDb | DbTransaction;

function audience(workspaceId: string, actorId: string) {
  return and(eq(privateEvents.workspaceId, workspaceId), eq(privateEvents.recipientId, actorId));
}

export function latestPrivateSequence(db: Store, workspaceId: string, actorId: string) {
  return (
    db
      .select({ sequence: privateEvents.sequence })
      .from(privateEvents)
      .where(audience(workspaceId, actorId))
      .orderBy(desc(privateEvents.sequence))
      .get()?.sequence ?? 0
  );
}

export function privateEventsAfter(db: Store, workspaceId: string, actorId: string, after: number, limit: number) {
  return db
    .select({
      eventId: privateEvents.eventId,
      workspaceId: privateEvents.workspaceId,
      sequence: privateEvents.sequence,
      type: privateEvents.type,
      version: privateEvents.version,
      actorId: privateEvents.actorId,
      sessionId: privateEvents.sessionId,
      entityId: privateEvents.entityId,
      occurredAt: privateEvents.occurredAt,
      payload: privateEvents.payload,
    })
    .from(privateEvents)
    .where(and(audience(workspaceId, actorId), gt(privateEvents.sequence, after)))
    .orderBy(asc(privateEvents.sequence))
    .limit(limit)
    .all();
}

export function appendPrivateEvent(
  tx: DbTransaction,
  event: Omit<EventEnvelope, "eventId" | "sequence" | "version" | "actor"> & { recipientId: string },
) {
  tx.insert(privateEvents)
    .values({
      ...event,
      eventId: randomUUID(),
      version: 1,
      sequence: latestPrivateSequence(tx, event.workspaceId, event.recipientId) + 1,
    })
    .run();
}
