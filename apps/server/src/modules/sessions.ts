import { randomUUID } from "node:crypto";
import { and, asc, eq, getTableColumns, gt } from "drizzle-orm";
import { sessionSchema } from "@agent-trace/contracts";
import type { Actor, Session, SessionPageQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, sessions } from "../infra/schema.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { requireExecutionHost } from "./execution-hosts.js";
import { createOnce } from "./idempotency.js";
import { cursorPage } from "./pages.js";
import { getWorkspace } from "./workspaces.js";

const projection = { ...getTableColumns(sessions), actorName: actors.name, actorAvatar: actors.avatar };

export function assertSessionOwner(
  tx: AgentTraceDb | DbTransaction,
  workspaceId: string,
  actorId: string,
  sessionId?: string,
  active = false,
) {
  if (!sessionId) return;
  const session = tx
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.workspaceId, workspaceId)))
    .get();
  if (!session) throw new DomainError(404, "SESSION_NOT_FOUND", "Session not found in this workspace.");
  if (session.actorId !== actorId)
    throw new DomainError(403, "SESSION_OWNER_REQUIRED", "Only the session owner may use it.");
  if (active && session.state !== "active")
    throw new DomainError(409, "SESSION_ENDED", "The session has already ended.");
  return session;
}

export class Sessions {
  constructor(private readonly db: AgentTraceDb) {}

  list(workspaceId: string, { cursor, limit = 50, state, actorId, actorType }: SessionPageQuery) {
    getWorkspace(this.db, workspaceId);
    const rows = this.db
      .select(projection)
      .from(sessions)
      .innerJoin(actors, eq(sessions.actorId, actors.id))
      .where(
        and(
          eq(sessions.workspaceId, workspaceId),
          cursor ? gt(sessions.id, cursor) : undefined,
          state ? eq(sessions.state, state) : undefined,
          actorId ? eq(sessions.actorId, actorId) : undefined,
          actorType ? eq(actors.type, actorType) : undefined,
        ),
      )
      .orderBy(asc(sessions.id))
      .limit(limit + 1)
      .all();
    return cursorPage(rows, limit);
  }

  get(workspaceId: string, id: string, db: AgentTraceDb | DbTransaction = this.db) {
    const session = db
      .select(projection)
      .from(sessions)
      .innerJoin(actors, eq(sessions.actorId, actors.id))
      .where(and(eq(sessions.workspaceId, workspaceId), eq(sessions.id, id)))
      .get();
    if (!session) throw new DomainError(404, "SESSION_NOT_FOUND", "Session not found.");
    return session;
  }

  start(actor: Actor, workspaceId: string, key?: string, hostId?: string): Session {
    return this.db.transaction(
      (tx) => {
        if (hostId) requireExecutionHost(tx, actor, hostId);
        return createOnce(
          tx,
          { actorId: actor.id, scope: `sessions:${workspaceId}`, key, input: hostId ? { hostId } : null },
          (value) => sessionSchema.parse(value),
          () => {
            getWorkspace(tx, workspaceId, true);
            const id = randomUUID();
            const now = new Date().toISOString();
            const session = tx
              .insert(sessions)
              .values({
                id,
                workspaceId,
                actorId: actor.id,
                hostId,
                startedAt: now,
              })
              .returning()
              .get();
            appendEvent(tx, {
              type: "session.started",
              actorId: actor.id,
              workspaceId,
              entityId: id,
              sessionId: id,
              occurredAt: now,
              payload: { revision: session.revision },
            });
            return { ...session, actorName: actor.name, actorAvatar: actor.avatar };
          },
        );
      },
      { behavior: "immediate" },
    );
  }

  end(actor: Actor, workspaceId: string, id: string, revision: number): Session {
    return this.db.transaction(
      (tx) => {
        const scope = and(eq(sessions.workspaceId, workspaceId), eq(sessions.id, id));
        const session = tx.select().from(sessions).where(scope).get();
        if (!session) throw new DomainError(404, "SESSION_NOT_FOUND", "Session not found.");
        if (session.actorId !== actor.id)
          throw new DomainError(403, "SESSION_OWNER_REQUIRED", "Only the session owner can end it.");
        checkRevision(session, revision);
        if (session.state === "ended") return { ...session, actorName: actor.name, actorAvatar: actor.avatar };

        const now = new Date().toISOString();
        const ended = tx
          .update(sessions)
          .set({
            state: "ended",
            endedAt: now,
            revision: revision + 1,
          })
          .where(scope)
          .returning()
          .get();
        appendEvent(tx, {
          type: "session.ended",
          actorId: actor.id,
          workspaceId,
          entityId: id,
          sessionId: id,
          occurredAt: now,
          payload: { revision: ended.revision },
        });
        return { ...ended, actorName: actor.name, actorAvatar: actor.avatar };
      },
      { behavior: "immediate" },
    );
  }
}
