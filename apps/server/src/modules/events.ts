import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, getTableColumns, gt } from "drizzle-orm";
import type { EventEnvelope } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, events } from "../infra/schema.js";

type EventInput = Omit<EventEnvelope, "eventId" | "sequence" | "version" | "sessionId" | "actor"> & {
  sessionId?: string;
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
    .select({
      ...getTableColumns(events),
      actor: {
        id: actors.id,
        type: actors.type,
        name: actors.name,
        avatar: actors.avatar,
      },
    })
    .from(events)
    .innerJoin(actors, eq(actors.id, events.actorId))
    .where(and(eq(events.workspaceId, workspaceId), gt(events.sequence, sequence)))
    .orderBy(asc(events.sequence))
    .limit(limit)
    .all();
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
