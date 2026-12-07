import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, or } from "drizzle-orm";
import type {
  Actor,
  DecideReservationAccess,
  RequestReservationAccess,
  ReservationAccessQuery,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { reservationAccessRequests, resourceReservations } from "../infra/schema.js";
import { DomainError } from "./errors.js";
import { appendPrivateEvent } from "./events.js";
import { cursorPage } from "./pages.js";
import { validReservation } from "./reservations.js";
import { requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

const requests = reservationAccessRequests;
type AccessRow = typeof requests.$inferSelect;

function audience(workspaceId: string, actorId: string) {
  return and(
    eq(requests.workspaceId, workspaceId),
    or(eq(requests.holderId, actorId), eq(requests.requesterId, actorId)),
  );
}

function notify(tx: DbTransaction, request: AccessRow, author: string, recipientId: string, type: string, at: string) {
  appendPrivateEvent(tx, {
    workspaceId: request.workspaceId,
    entityId: request.id,
    actorId: author,
    recipientId,
    type,
    sessionId: null,
    occurredAt: at,
    payload: {},
  });
}

export class ReservationAccess {
  constructor(private readonly db: AgentTraceDb) {}

  list(actor: Actor, workspaceId: string, { cursor, limit = 50, state }: ReservationAccessQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      return cursorPage(
        tx
          .select()
          .from(requests)
          .where(
            and(
              audience(workspaceId, actor.id),
              cursor ? gt(requests.id, cursor) : undefined,
              state ? eq(requests.state, state) : undefined,
            ),
          )
          .orderBy(asc(requests.id))
          .limit(limit + 1)
          .all(),
        limit,
      );
    });
  }

  request(actor: Actor, workspaceId: string, reservationId: string, { reason }: RequestReservationAccess) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        getWorkspace(tx, workspaceId, true);
        const at = new Date().toISOString();
        const reservation = tx
          .select({ actorId: resourceReservations.actorId })
          .from(resourceReservations)
          .where(
            and(
              eq(resourceReservations.id, reservationId),
              eq(resourceReservations.workspaceId, workspaceId),
              validReservation(at),
            ),
          )
          .get();
        if (!reservation)
          throw new DomainError(404, "RESERVATION_NOT_FOUND", "There is no active reservation with this ID.");
        if (reservation.actorId === actor.id)
          throw new DomainError(422, "RESERVATION_REQUEST_SELF", "Ask another reservation holder.");
        const pending = tx
          .select()
          .from(requests)
          .where(
            and(
              eq(requests.reservationId, reservationId),
              eq(requests.requesterId, actor.id),
              eq(requests.state, "pending"),
            ),
          )
          .get();
        if (pending) {
          if (pending.reason === reason) return pending;
          throw new DomainError(
            409,
            "RESERVATION_REQUEST_PENDING",
            "There is already a pending request for this reservation.",
          );
        }
        const request = tx
          .insert(requests)
          .values({
            id: randomUUID(),
            workspaceId,
            reservationId,
            holderId: reservation.actorId,
            requesterId: actor.id,
            reason,
            state: "pending",
            requestedAt: at,
          })
          .returning()
          .get();
        notify(tx, request, actor.id, request.holderId, "reservation.access_requested", at);
        return request;
      },
      { behavior: "immediate" },
    );
  }

  decide(actor: Actor, workspaceId: string, requestId: string, { decision, note }: DecideReservationAccess) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        getWorkspace(tx, workspaceId, true);
        const request = tx
          .select()
          .from(requests)
          .where(and(audience(workspaceId, actor.id), eq(requests.id, requestId)))
          .get();
        if (!request) throw new DomainError(404, "RESERVATION_REQUEST_NOT_FOUND", "Access request not found.");
        if (request.holderId !== actor.id) {
          throw new DomainError(
            403,
            "RESERVATION_OWNER_REQUIRED",
            "Only the reservation holder can decide this request.",
          );
        }
        if (request.state === decision && request.note === (note ?? null)) return request;
        if (request.state !== "pending") {
          throw new DomainError(409, "RESERVATION_REQUEST_DECIDED", "This request has already been decided.");
        }
        const at = new Date().toISOString();
        const updated = tx
          .update(requests)
          .set({ state: decision, note, decidedAt: at })
          .where(eq(requests.id, request.id))
          .returning()
          .get();
        notify(tx, updated, actor.id, request.requesterId, "reservation.access_decided", at);
        return updated;
      },
      { behavior: "immediate" },
    );
  }
}
