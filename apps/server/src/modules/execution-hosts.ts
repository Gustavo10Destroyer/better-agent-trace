import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNull, ne, sql } from "drizzle-orm";
import { executionHostSchema } from "@agent-trace/contracts";
import type { Actor, CreateExecutionHost, ExecutionHost, PageQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, executionHostGrants, executionHosts, sessions } from "../infra/schema.js";
import { nativeExecutionPlatform } from "./directory.js";
import { DomainError } from "./errors.js";
import { appendEvent, appendPrivateEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import { cursorPage } from "./pages.js";
import { requireHost } from "./permissions.js";

type Store = AgentTraceDb | DbTransaction;

function publicHost(host: typeof executionHosts.$inferSelect): ExecutionHost {
  return {
    ...host,
    platform: host.platform === "native" ? nativeExecutionPlatform : host.platform,
    local: host.platform === "native",
  };
}

export function executionHostScope(actor: Actor) {
  if (actor.isHost) return;
  return sql`(${executionHosts.platform} = 'native' OR EXISTS (SELECT 1 FROM ${executionHostGrants}
    WHERE ${executionHostGrants.hostId} = ${executionHosts.id}
    AND ${executionHostGrants.actorId} = ${actor.id} AND ${executionHostGrants.revokedAt} IS NULL))`;
}

export function requireExecutionHost(db: Store, actor: Actor, id: string) {
  const found = db
    .select()
    .from(executionHosts)
    .where(and(eq(executionHosts.id, id), executionHostScope(actor)))
    .get();
  if (!found) throw new DomainError(404, "EXECUTION_HOST_NOT_FOUND", "Execution host not found.");
  return publicHost(found);
}

export function localExecutionHost(db: Store) {
  const found = db.select().from(executionHosts).where(eq(executionHosts.platform, "native")).get();
  if (!found) throw new Error("Local execution host is missing.");
  return publicHost(found);
}

export class ExecutionHosts {
  constructor(private readonly db: AgentTraceDb) {}

  list(actor: Actor, { cursor, limit = 50 }: PageQuery) {
    const rows = this.db
      .select()
      .from(executionHosts)
      .where(and(executionHostScope(actor), cursor ? gt(executionHosts.id, cursor) : undefined))
      .orderBy(asc(executionHosts.id))
      .limit(limit + 1)
      .all();
    return cursorPage(rows.map(publicHost), limit);
  }

  create(actor: Actor, input: CreateExecutionHost, key?: string) {
    requireHost(actor);
    return this.db.transaction(
      (tx) =>
        createOnce(tx, { actorId: actor.id, scope: "execution-hosts", key, input }, executionHostSchema.parse, () =>
          publicHost(
            tx
              .insert(executionHosts)
              .values({ ...input, id: randomUUID(), createdAt: new Date().toISOString() })
              .returning()
              .get(),
          ),
        ),
      { behavior: "immediate" },
    );
  }

  grants(actor: Actor, hostId: string, { cursor, limit = 50 }: PageQuery) {
    requireHost(actor);
    requireExecutionHost(this.db, actor, hostId);
    const rows = this.db
      .select()
      .from(executionHostGrants)
      .where(and(eq(executionHostGrants.hostId, hostId), cursor ? gt(executionHostGrants.actorId, cursor) : undefined))
      .orderBy(asc(executionHostGrants.actorId))
      .limit(limit + 1)
      .all()
      .map((grant) => ({ ...grant, id: grant.actorId }));
    return cursorPage(rows, limit);
  }

  setGrant(actor: Actor, hostId: string, actorId: string, active: boolean) {
    requireHost(actor);
    return this.db.transaction(
      (tx) => {
        if (requireExecutionHost(tx, actor, hostId).local) {
          throw new DomainError(409, "LOCAL_EXECUTION_HOST", "Local execution uses the workspace access policy.");
        }
        const scope = and(eq(executionHostGrants.hostId, hostId), eq(executionHostGrants.actorId, actorId));
        const grant = tx.select().from(executionHostGrants).where(scope).get();
        const now = new Date().toISOString();
        if (active) {
          const participant = tx
            .select({ id: actors.id })
            .from(actors)
            .where(and(eq(actors.id, actorId), ne(actors.type, "system"), isNull(actors.deactivatedAt)))
            .get();
          if (!participant) throw new DomainError(404, "PARTICIPANT_NOT_FOUND", "Active participant not found.");
          if (grant && !grant.revokedAt) return grant;
          return tx
            .insert(executionHostGrants)
            .values({ hostId, actorId, grantedAt: now })
            .onConflictDoUpdate({
              target: [executionHostGrants.hostId, executionHostGrants.actorId],
              set: { grantedAt: now, revokedAt: null },
            })
            .returning()
            .get();
        }
        if (!grant) throw new DomainError(404, "EXECUTION_HOST_GRANT_NOT_FOUND", "Execution host grant not found.");
        if (grant.revokedAt) return grant;
        const revoked = tx.update(executionHostGrants).set({ revokedAt: now }).where(scope).returning().get();
        const ended = tx
          .update(sessions)
          .set({ state: "ended", endedAt: now, revision: sql`${sessions.revision} + 1` })
          .where(and(eq(sessions.hostId, hostId), eq(sessions.actorId, actorId), eq(sessions.state, "active")))
          .returning({ id: sessions.id, workspaceId: sessions.workspaceId, revision: sessions.revision })
          .all();
        for (const session of ended) {
          appendEvent(tx, {
            type: "session.ended",
            actorId: actor.id,
            workspaceId: session.workspaceId,
            entityId: session.id,
            sessionId: session.id,
            occurredAt: now,
            payload: { reason: "execution_host_revoked", revision: session.revision },
          });
          appendPrivateEvent(tx, {
            type: "execution_host.access_revoked",
            recipientId: actorId,
            actorId: actor.id,
            workspaceId: session.workspaceId,
            entityId: hostId,
            sessionId: session.id,
            occurredAt: now,
            payload: { sessionRevision: session.revision },
          });
        }
        return revoked;
      },
      { behavior: "immediate" },
    );
  }
}
