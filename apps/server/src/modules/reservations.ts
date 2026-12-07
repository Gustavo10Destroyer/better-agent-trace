import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { resourceIdSchema } from "@agent-trace/contracts";
import type {
  Actor,
  CoordinationRepositoryInput,
  PageQuery,
  ReleaseReservation,
  ReservationConflictQuery,
  ReservationListQuery,
  ReservationMode,
  ReservationResource,
  ReserveResources,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import {
  actors,
  cardTasks,
  coordinationRepositories,
  privateEvents,
  resourceReservations,
  sessions,
  workspaceMembers,
  workspaces,
} from "../infra/schema.js";
import { requireWorkspaceCard } from "./card-scope.js";
import { DomainError } from "./errors.js";
import { appendEvent, appendPrivateEvent } from "./events.js";
import { requireExecutionHost } from "./execution-hosts.js";
import { createOnce } from "./idempotency.js";
import { issueLease, leaseDeadline, leaseUnavailable } from "./leases.js";
import { cursorPage } from "./pages.js";
import { normalizeReservationKey, overlapsResource } from "./reservation-keys.js";
import { assertSessionOwner } from "./sessions.js";
import { systemActor } from "./system-actors.js";
import { requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

type Store = AgentTraceDb | DbTransaction;
type Reservation = typeof resourceReservations.$inferSelect;
type EndReason = NonNullable<Reservation["endReason"]>;
type ReservationConflict = {
  reservationId: string;
  actorId: string;
  mode: ReservationMode;
  key: ReservationResource;
  conflictsWith: ReservationResource;
  blocking: boolean;
};

class BlockingReservation extends Error {
  constructor(
    readonly conflict: ReservationConflict,
    readonly at: Date,
  ) {
    super("A resource overlaps another active reservation.");
  }
}

function notifyConflict(
  tx: DbTransaction,
  workspaceId: string,
  actorId: string,
  sessionId: string | undefined,
  { conflict, at }: BlockingReservation,
) {
  const recent = tx
    .select({ id: privateEvents.eventId })
    .from(privateEvents)
    .where(
      and(
        eq(privateEvents.workspaceId, workspaceId),
        eq(privateEvents.type, "reservation.conflict"),
        eq(privateEvents.entityId, conflict.reservationId),
        eq(privateEvents.recipientId, conflict.actorId),
        eq(privateEvents.actorId, actorId),
        gt(privateEvents.occurredAt, new Date(at.getTime() - 60_000).toISOString()),
      ),
    )
    .get();
  if (recent) return;
  appendPrivateEvent(tx, {
    workspaceId,
    recipientId: conflict.actorId,
    actorId,
    sessionId: sessionId ?? null,
    entityId: conflict.reservationId,
    type: "reservation.conflict",
    payload: {},
    occurredAt: at.toISOString(),
  });
}

function authorityIsActive() {
  return sql`EXISTS (SELECT 1 FROM ${actors} JOIN ${workspaces} ON ${workspaces.id} = ${resourceReservations.workspaceId}
    WHERE ${actors.id} = ${resourceReservations.actorId} AND ${actors.deactivatedAt} IS NULL
    AND ${workspaces.archivedAt} IS NULL AND (${actors.limitedToWorkspaces} = 0 OR EXISTS (
      SELECT 1 FROM ${workspaceMembers} WHERE ${workspaceMembers.actorId} = ${resourceReservations.actorId}
      AND ${workspaceMembers.workspaceId} = ${resourceReservations.workspaceId}
      AND ${workspaceMembers.role} = 'editor'
    ))) AND (${resourceReservations.sessionId} IS NULL OR EXISTS (
      SELECT 1 FROM ${sessions} WHERE ${sessions.id} = ${resourceReservations.sessionId}
      AND ${sessions.workspaceId} = ${resourceReservations.workspaceId}
      AND ${sessions.actorId} = ${resourceReservations.actorId} AND ${sessions.state} = 'active'
    ))`;
}

export function validReservation(at: string) {
  return and(isNull(resourceReservations.endedAt), gt(resourceReservations.expiresAt, at), authorityIsActive());
}

function activeReservations(
  tx: DbTransaction,
  workspaceId: string,
  actorId: string,
  sessionId: string | null,
  at: string,
) {
  return tx
    .select()
    .from(resourceReservations)
    .where(
      and(
        eq(resourceReservations.workspaceId, workspaceId),
        validReservation(at),
        sql`NOT (${resourceReservations.actorId} = ${actorId} AND ${resourceReservations.sessionId} IS ${sessionId})`,
      ),
    )
    .orderBy(asc(resourceReservations.id))
    .all();
}

function* conflicts(reservations: Reservation[], resources: ReservationResource[], mode: ReservationMode) {
  for (const reservation of reservations) {
    if (mode === "shared" && reservation.mode === "shared") continue;
    const blocking = mode !== "advisory" && reservation.mode !== "advisory";
    for (const key of resources) {
      for (const conflictsWith of reservation.resources) {
        if (overlapsResource(key, conflictsWith)) {
          yield {
            reservationId: reservation.id,
            actorId: reservation.actorId,
            mode: reservation.mode,
            key,
            conflictsWith,
            blocking,
          };
        }
      }
    }
  }
}

function normalizeBatch(tx: DbTransaction, actor: Actor, workspaceId: string, resources: ReservationResource[]) {
  const seen = new Map<string, ReservationResource>();
  for (const resource of resources) {
    let pathCase: "sensitive" | "insensitive" = "sensitive";
    if ("repositoryId" in resource) {
      const repository = tx
        .select({ pathCase: coordinationRepositories.pathCase })
        .from(coordinationRepositories)
        .where(
          and(
            eq(coordinationRepositories.id, resource.repositoryId),
            eq(coordinationRepositories.workspaceId, workspaceId),
          ),
        )
        .get();
      if (!repository) throw new DomainError(404, "REPOSITORY_NOT_FOUND", "Repository not found in this workspace.");
      pathCase = repository.pathCase;
    } else if (resource.hostId) {
      requireExecutionHost(tx, actor, resource.hostId);
    }
    const normalized = normalizeReservationKey(resource, pathCase);
    seen.set(
      JSON.stringify([
        normalized.kind,
        "repositoryId" in normalized ? normalized.repositoryId : normalized.hostId,
        normalized.key,
      ]),
      normalized,
    );
  }
  return [...seen.values()];
}

function requireReservation(tx: DbTransaction, workspaceId: string, id: string) {
  const reservation = tx
    .select()
    .from(resourceReservations)
    .where(and(eq(resourceReservations.workspaceId, workspaceId), eq(resourceReservations.id, id)))
    .get();
  if (!reservation) throw new DomainError(404, "RESERVATION_NOT_FOUND", "Reservation not found in this workspace.");
  return reservation;
}

function record(tx: DbTransaction, type: string, reservation: Reservation, actorId: string, occurredAt: string) {
  appendEvent(tx, {
    workspaceId: reservation.workspaceId,
    actorId,
    ...(reservation.sessionId ? { sessionId: reservation.sessionId } : {}),
    entityId: reservation.id,
    type,
    occurredAt,
    payload: {
      holderId: reservation.actorId,
      mode: reservation.mode,
      cardId: reservation.cardId,
      endReason: reservation.endReason,
    },
  });
}

function endReservation(
  tx: DbTransaction,
  reservation: Reservation,
  actorId: string,
  at: string,
  endReason: EndReason,
  detail: string | null = null,
) {
  const ended = { ...reservation, endedAt: at, endReason, detail };
  tx.update(resourceReservations)
    .set({ endedAt: at, endReason, detail })
    .where(eq(resourceReservations.id, reservation.id))
    .run();
  record(
    tx,
    endReason === "expired" || endReason === "session_ended" ? "reservation.expired" : "reservation.released",
    ended,
    actorId,
    at,
  );
  return ended;
}

function invalidReservations(db: Store, at: string) {
  return db
    .select()
    .from(resourceReservations)
    .where(
      and(
        isNull(resourceReservations.endedAt),
        or(lte(resourceReservations.expiresAt, at), sql`NOT (${authorityIsActive()})`),
      ),
    )
    .orderBy(asc(resourceReservations.expiresAt), asc(resourceReservations.id))
    .limit(64)
    .all();
}

export class Reservations {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly leaseMs: number,
  ) {}

  listRepositories(actor: Actor, workspaceId: string, { cursor, limit = 50 }: PageQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      return cursorPage(
        tx
          .select()
          .from(coordinationRepositories)
          .where(
            and(
              eq(coordinationRepositories.workspaceId, workspaceId),
              cursor ? gt(coordinationRepositories.id, cursor) : undefined,
            ),
          )
          .orderBy(asc(coordinationRepositories.id))
          .limit(limit + 1)
          .all(),
        limit,
      );
    });
  }

  createRepository(actor: Actor, workspaceId: string, input: CoordinationRepositoryInput) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        getWorkspace(tx, workspaceId, true);
        const pathCase = input.pathCase ?? "sensitive";
        const existing = tx
          .select()
          .from(coordinationRepositories)
          .where(
            and(eq(coordinationRepositories.workspaceId, workspaceId), eq(coordinationRepositories.key, input.key)),
          )
          .get();
        if (existing) {
          if (existing.name === input.name && existing.pathCase === pathCase) return existing;
          throw new DomainError(409, "REPOSITORY_KEY_IN_USE", "This repository key is already registered.");
        }
        const repository = tx
          .insert(coordinationRepositories)
          .values({ ...input, workspaceId, pathCase, id: randomUUID(), createdAt: new Date().toISOString() })
          .returning()
          .get();
        appendEvent(tx, {
          workspaceId,
          actorId: actor.id,
          entityId: repository.id,
          type: "coordination.repository_registered",
          occurredAt: repository.createdAt,
          payload: {},
        });
        return repository;
      },
      { behavior: "immediate" },
    );
  }

  preview(actor: Actor, workspaceId: string, input: ReservationConflictQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId, true);
      assertSessionOwner(tx, workspaceId, actor.id, input.sessionId, true);
      const resources = normalizeBatch(tx, actor, workspaceId, input.resources);
      const reservations = activeReservations(
        tx,
        workspaceId,
        actor.id,
        input.sessionId ?? null,
        new Date().toISOString(),
      );
      const matches: ReservationConflict[] = [];
      for (const match of conflicts(reservations, resources, input.mode)) {
        if (matches.length === 100) return { resources, conflicts: matches, truncated: true };
        matches.push(match);
      }
      return { resources, conflicts: matches, truncated: false };
    });
  }

  reserve(actor: Actor, workspaceId: string, input: ReserveResources, key?: string) {
    const result = this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        getWorkspace(tx, workspaceId, true);
        try {
          const id = createOnce(
            tx,
            { actorId: actor.id, scope: `reserve:${workspaceId}`, key, input },
            resourceIdSchema.parse,
            () => {
              if (actor.type === "agent" && !input.sessionId) {
                throw new DomainError(
                  422,
                  "RESERVATION_SESSION_REQUIRED",
                  "Agents reserve resources through an active session.",
                );
              }
              assertSessionOwner(tx, workspaceId, actor.id, input.sessionId, true);
              if (input.cardId) {
                requireWorkspaceCard(tx, workspaceId, input.cardId, true);
                const task = tx
                  .select({ id: cardTasks.cardId })
                  .from(cardTasks)
                  .where(and(eq(cardTasks.workspaceId, workspaceId), eq(cardTasks.cardId, input.cardId)))
                  .get();
                if (!task)
                  throw new DomainError(404, "TASK_NOT_FOUND", "Operational task not found in this workspace.");
              }
              const at = new Date();
              const resources = normalizeBatch(tx, actor, workspaceId, input.resources);
              const holders = activeReservations(tx, workspaceId, actor.id, input.sessionId ?? null, at.toISOString());
              for (const match of conflicts(holders, resources, input.mode)) {
                if (match.blocking) throw new BlockingReservation(match, at);
              }
              const reservation = tx
                .insert(resourceReservations)
                .values({
                  ...issueLease(actor.id, at, this.leaseMs),
                  workspaceId,
                  sessionId: input.sessionId,
                  cardId: input.cardId,
                  mode: input.mode,
                  resources,
                })
                .returning()
                .get();
              record(tx, "reservation.acquired", reservation, actor.id, reservation.acquiredAt);
              return reservation.id;
            },
          );
          return requireReservation(tx, workspaceId, id);
        } catch (error) {
          if (!(error instanceof BlockingReservation)) throw error;
          notifyConflict(tx, workspaceId, actor.id, input.sessionId, error);
          return null;
        }
      },
      { behavior: "immediate" },
    );
    if (!result) throw new DomainError(409, "RESOURCE_CONFLICT", "A resource overlaps another active reservation.");
    return result;
  }

  list(
    actor: Actor,
    workspaceId: string,
    { state, actorId, sessionId, cursor, limit = 50, conflicts }: ReservationListQuery,
  ) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      return cursorPage(
        tx
          .select()
          .from(resourceReservations)
          .where(
            and(
              eq(resourceReservations.workspaceId, workspaceId),
              state === "history" ? undefined : validReservation(new Date().toISOString()),
              actorId ? eq(resourceReservations.actorId, actorId) : undefined,
              sessionId ? eq(resourceReservations.sessionId, sessionId) : undefined,
              conflicts
                ? sql`EXISTS (SELECT 1 FROM ${privateEvents} WHERE
            ${privateEvents.workspaceId} = ${workspaceId} AND ${privateEvents.recipientId} = ${actor.id}
            AND ${privateEvents.entityId} = ${resourceReservations.id} AND ${privateEvents.type} = 'reservation.conflict')`
                : undefined,
              cursor ? gt(resourceReservations.id, cursor) : undefined,
            ),
          )
          .orderBy(asc(resourceReservations.id))
          .limit(limit + 1)
          .all(),
        limit,
      );
    });
  }

  renew(actor: Actor, workspaceId: string, id: string) {
    return this.renewBatch(actor, workspaceId, [id]).items[0]!;
  }

  renewBatch(actor: Actor, workspaceId: string, ids: string[]) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        const at = new Date();
        const serverTime = at.toISOString();
        const items = [...new Set(ids)].map((id) => {
          const live = tx
            .select()
            .from(resourceReservations)
            .where(
              and(
                eq(resourceReservations.id, id),
                eq(resourceReservations.workspaceId, workspaceId),
                eq(resourceReservations.actorId, actor.id),
                validReservation(serverTime),
              ),
            )
            .get();
          if (!live) throw leaseUnavailable();
          const expiresAt = leaseDeadline(at, this.leaseMs, live.expiresAt);
          tx.update(resourceReservations).set({ expiresAt }).where(eq(resourceReservations.id, id)).run();
          return { ...live, expiresAt };
        });
        return { items, serverTime };
      },
      { behavior: "immediate" },
    );
  }

  release(actor: Actor, workspaceId: string, id: string, { reason }: ReleaseReservation) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        const reservation = requireReservation(tx, workspaceId, id);
        const otherHolder = reservation.actorId !== actor.id;
        if (otherHolder && !actor.isHost) {
          throw new DomainError(
            403,
            "RESERVATION_OWNER_REQUIRED",
            "Only the holder or Host may release this reservation.",
          );
        }
        if (otherHolder && !reason)
          throw new DomainError(422, "RELEASE_REASON_REQUIRED", "An administrative release needs a reason.");
        return reservation.endedAt
          ? reservation
          : endReservation(
              tx,
              reservation,
              actor.id,
              new Date().toISOString(),
              otherHolder ? "administrative" : "released",
              reason,
            );
      },
      { behavior: "immediate" },
    );
  }

  reap() {
    const at = new Date().toISOString();
    if (!invalidReservations(this.db, at).length) return;
    this.db.transaction(
      (tx) => {
        const invalid = invalidReservations(tx, at);
        if (!invalid.length) return;
        const actor = systemActor(tx, "Coordination", at);
        for (const reservation of invalid) {
          endReservation(tx, reservation, actor.id, at, reservation.expiresAt <= at ? "expired" : "session_ended");
        }
      },
      { behavior: "immediate" },
    );
  }
}
