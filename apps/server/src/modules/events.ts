import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { EventEnvelope } from "@agent-trace/contracts";
import type { DbTransaction } from "../infra/database.js";
import { events } from "../infra/schema.js";

type EventInput = Omit<EventEnvelope, "eventId" | "sequence" | "version" | "sessionId"> & { sessionId?: string };

export function appendEvent(tx: DbTransaction, event: EventInput) {
  const last = tx
    .select({ sequence: events.sequence })
    .from(events)
    .where(eq(events.workspaceId, event.workspaceId))
    .orderBy(desc(events.sequence))
    .get();
  tx.insert(events)
    .values({
      eventId: randomUUID(),
      sequence: (last?.sequence ?? 0) + 1,
      version: 1,
      sessionId: null,
      ...event,
    })
    .run();
}
