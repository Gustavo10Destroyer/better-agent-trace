import { and, asc, countDistinct, desc, eq, gt, sql } from "drizzle-orm";
import { coordinationParticipantPageSchema } from "@agent-trace/contracts";
import type { Actor, CoordinationParticipant, CoordinationParticipantQuery } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, events, privateEvents, resourceReservations, sessions } from "../infra/schema.js";
import { inboxCounts } from "./messages.js";
import { cursorPage } from "./pages.js";
import type { WorkspacePresence } from "./presence.js";
import { validReservation } from "./reservations.js";
import { taskCounts } from "./tasks.js";
import { eligibleWorkspaceParticipant, requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

function operationalState(tx: DbTransaction, workspaceId: string) {
  return sql<CoordinationParticipant["state"]>`(${tx
    .select({ state: sql`json_extract(${events.payload}, '$.state')` })
    .from(events)
    .innerJoin(sessions, eq(events.entityId, sessions.id))
    .where(
      and(
        eq(events.actorId, actors.id),
        eq(events.workspaceId, workspaceId),
        eq(events.type, "session.operational_status"),
        eq(sessions.state, "active"),
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)})`;
}

export class CoordinationOverview {
  constructor(
    private readonly db: AgentTraceDb,
    private readonly presence: WorkspacePresence,
  ) {}

  participants(actor: Actor, workspaceId: string, { q, cursor, limit = 50 }: CoordinationParticipantQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      const lastActivityAt = sql<string | null>`(${tx
        .select({ at: events.occurredAt })
        .from(events)
        .where(and(eq(events.actorId, actors.id), eq(events.workspaceId, workspaceId)))
        .orderBy(desc(events.sequence))
        .limit(1)})`;
      return coordinationParticipantPageSchema.parse(
        cursorPage(
          tx
            .select({
              id: actors.id,
              type: actors.type,
              name: actors.name,
              avatar: actors.avatar,
              integration: actors.integration,
              state: operationalState(tx, workspaceId),
              lastActivityAt,
            })
            .from(actors)
            .where(
              and(
                eligibleWorkspaceParticipant(workspaceId),
                cursor ? gt(actors.id, cursor) : undefined,
                q ? sql`instr(fold_text(${actors.name}), fold_text(${q})) > 0` : undefined,
              ),
            )
            .orderBy(asc(actors.id))
            .limit(limit + 1)
            .all(),
          limit,
        ),
      );
    });
  }

  get(actor: Actor, workspaceId: string) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      const at = new Date().toISOString();
      const online = this.presence.snapshot(workspaceId).participants.filter(({ actor }) => actor.type === "agent");
      const agents = { connected: online.length, working: 0, idle: 0, blocked: 0, waiting: 0 };
      const states = tx
        .select({ state: operationalState(tx, workspaceId) })
        .from(actors)
        .where(and(eligibleWorkspaceParticipant(workspaceId), eq(actors.type, "agent")))
        .all();
      for (const { state } of states) {
        if (state) agents[state] += 1;
      }
      const conflicts = tx
        .select({ total: countDistinct(privateEvents.entityId) })
        .from(privateEvents)
        .innerJoin(resourceReservations, eq(privateEvents.entityId, resourceReservations.id))
        .where(
          and(
            eq(privateEvents.workspaceId, workspaceId),
            eq(privateEvents.recipientId, actor.id),
            eq(privateEvents.type, "reservation.conflict"),
            validReservation(at),
          ),
        )
        .get()!.total;
      return { agents, tasks: taskCounts(tx, workspaceId, at), inbox: inboxCounts(tx, actor, workspaceId), conflicts };
    });
  }
}
