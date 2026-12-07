import { and, asc, eq, exists, gt, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { kanbanItems, sessions, taskLeases } from "../infra/schema.js";
import { appendEvent } from "./events.js";
import { leaseUnavailable } from "./leases.js";
import { systemActor } from "./system-actors.js";

export type TaskLeaseRow = typeof taskLeases.$inferSelect;
type EndReason = NonNullable<TaskLeaseRow["endReason"]>;

function sessionIsActive() {
  return sql`EXISTS (SELECT 1 FROM ${sessions} WHERE
    ${sessions.id} = ${taskLeases.sessionId}
    AND ${sessions.workspaceId} = ${taskLeases.workspaceId}
    AND ${sessions.actorId} = ${taskLeases.actorId}
    AND ${sessions.state} = 'active')`;
}

export function validTaskLease(at: string) {
  return and(isNull(taskLeases.endedAt), gt(taskLeases.expiresAt, at), sessionIsActive());
}

export function requireTaskLease(
  tx: DbTransaction,
  workspaceId: string,
  cardId: string,
  actorId: string,
  { leaseId, sessionId }: { leaseId: string; sessionId: string },
  at: string,
) {
  const row = tx
    .select()
    .from(taskLeases)
    .where(
      and(
        validTaskLease(at),
        eq(taskLeases.id, leaseId),
        eq(taskLeases.cardId, cardId),
        eq(taskLeases.workspaceId, workspaceId),
        eq(taskLeases.actorId, actorId),
        eq(taskLeases.sessionId, sessionId),
      ),
    )
    .get();
  if (!row) throw leaseUnavailable();
  return row;
}

export function endTaskLease(tx: DbTransaction, lease: TaskLeaseRow, at: string, reason: EndReason, actorId: string) {
  tx.update(taskLeases).set({ endedAt: at, endReason: reason }).where(eq(taskLeases.id, lease.id)).run();
  appendEvent(tx, {
    type: "task.lease_ended",
    workspaceId: lease.workspaceId,
    entityId: lease.cardId,
    actorId,
    sessionId: lease.sessionId,
    occurredAt: at,
    payload: { leaseId: lease.id, holderId: lease.actorId, reason },
  });
}

function invalidLeases(tx: AgentTraceDb | DbTransaction, at: string, cardId?: string) {
  return tx
    .select()
    .from(taskLeases)
    .where(
      and(
        isNull(taskLeases.endedAt),
        or(lte(taskLeases.expiresAt, at), sql`NOT ${sessionIsActive()}`),
        cardId ? eq(taskLeases.cardId, cardId) : undefined,
      ),
    )
    .orderBy(asc(taskLeases.expiresAt), asc(taskLeases.id))
    .limit(64)
    .all();
}

export function expireTaskLeases(tx: DbTransaction, at: string, cardId?: string) {
  const invalid = invalidLeases(tx, at, cardId);
  if (!invalid.length) return;
  const actor = systemActor(tx, "Coordination", at);
  for (const lease of invalid) {
    endTaskLease(tx, lease, at, lease.expiresAt <= at ? "expired" : "session_ended", actor.id);
  }
}

export function reapTaskLeases(db: AgentTraceDb) {
  const at = new Date().toISOString();
  if (!invalidLeases(db, at).length) return;
  db.transaction((tx) => expireTaskLeases(tx, at), { behavior: "immediate" });
}

const taskCard = alias(kanbanItems, "lease_card");
const taskList = alias(kanbanItems, "lease_list");

export function archiveTaskLeases(
  tx: DbTransaction,
  workspaceId: string,
  actorId: string,
  at: string,
  item?: { id: string; kind: "board" | "list" | "card" },
) {
  const parentScope =
    item && item.kind !== "card"
      ? exists(
          tx
            .select({ id: taskCard.id })
            .from(taskCard)
            .innerJoin(taskList, eq(taskCard.parentId, taskList.id))
            .where(
              and(
                eq(taskCard.id, taskLeases.cardId),
                eq(item.kind === "list" ? taskList.id : taskList.parentId, item.id),
              ),
            ),
        )
      : undefined;
  const rows = tx
    .select()
    .from(taskLeases)
    .where(
      and(
        eq(taskLeases.workspaceId, workspaceId),
        isNull(taskLeases.endedAt),
        item?.kind === "card" ? eq(taskLeases.cardId, item.id) : parentScope,
      ),
    )
    .all();
  for (const lease of rows) endTaskLease(tx, lease, at, "archived", actorId);
}
