import { and, desc, eq } from "drizzle-orm";
import { sessionOperationalStatusSchema } from "@agent-trace/contracts";
import type { Actor, ReportSessionStatus } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { events } from "../infra/schema.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { requireExecutionHost } from "./execution-hosts.js";
import { assertSessionOwner, Sessions } from "./sessions.js";
import { requireWorkspaceAccess } from "./workspace-access.js";

const statusEvent = "session.operational_status";

function latestStatus(db: AgentTraceDb | DbTransaction, workspaceId: string, sessionId: string) {
  const event = db
    .select({ payload: events.payload, actorId: events.actorId, reportedAt: events.occurredAt })
    .from(events)
    .where(and(eq(events.workspaceId, workspaceId), eq(events.entityId, sessionId), eq(events.type, statusEvent)))
    .orderBy(desc(events.sequence))
    .get();
  if (!event) return null;
  return sessionOperationalStatusSchema.parse({
    ...event.payload,
    sessionId,
    actorId: event.actorId,
    reportedAt: event.reportedAt,
  });
}

export class SessionStatus {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly sessions: Sessions,
  ) {}

  get(workspaceId: string, sessionId: string) {
    return this.db.transaction((tx) => ({
      status:
        this.sessions.get(workspaceId, sessionId, tx).state === "active"
          ? latestStatus(tx, workspaceId, sessionId)
          : null,
    }));
  }

  report(actor: Actor, workspaceId: string, sessionId: string, input: ReportSessionStatus) {
    if (actor.type !== "agent") {
      throw new DomainError(403, "AGENT_REQUIRED", "An authenticated agent must report its own operational status.");
    }
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        const session = assertSessionOwner(tx, workspaceId, actor.id, sessionId, true);
        if (session?.hostId) requireExecutionHost(tx, actor, session.hostId);
        const current = latestStatus(tx, workspaceId, sessionId);
        checkRevision(current ?? { revision: 0 }, input.revision);
        if (
          current?.state === input.state &&
          current.source.integration === input.source.integration &&
          current.source.version === input.source.version
        ) {
          return current;
        }
        const reportedAt = new Date().toISOString();
        const source = {
          integration: input.source.integration,
          ...(input.source.version === undefined ? {} : { version: input.source.version }),
        };
        const payload = { state: input.state, source, revision: input.revision + 1 };
        appendEvent(tx, {
          type: statusEvent,
          workspaceId,
          actorId: actor.id,
          entityId: sessionId,
          sessionId,
          occurredAt: reportedAt,
          payload,
        });
        return { ...payload, sessionId, actorId: actor.id, reportedAt };
      },
      { behavior: "immediate" },
    );
  }
}
