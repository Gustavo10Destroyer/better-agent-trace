import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, lt } from "drizzle-orm";
import type { EventEnvelope, WorkspaceHistoryQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, events } from "../infra/schema.js";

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

export function eventsAfter(db: AgentTraceDb, workspaceId: string, sequence: number, limit: number) {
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
