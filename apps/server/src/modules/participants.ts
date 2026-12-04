import { randomUUID } from "node:crypto";
import { and, asc, eq, getTableColumns, gt, inArray, isNull, sql } from "drizzle-orm";
import { participantSchema } from "@agent-trace/contracts";
import type { Actor, PageQuery } from "@agent-trace/contracts";
import type { createParticipantSchema, editParticipantSchema } from "@agent-trace/contracts";
import type { z } from "zod";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, agentCredentials, events, sessions, workspaceMembers } from "../infra/schema.js";
import { issueActorToken } from "./actors.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { cursorPage } from "./pages.js";
import { getWorkspace } from "./workspaces.js";

const summary = {
  ...getTableColumns(actors),
  hasCredential: sql`EXISTS (SELECT 1 FROM ${agentCredentials}
    WHERE ${agentCredentials.actorId} = "actors"."id" AND ${agentCredentials.revokedAt} IS NULL)`.mapWith(Boolean),
  lastActivityAt: sql<string | null>`(SELECT max(${events.occurredAt}) FROM ${events}
    WHERE ${events.actorId} = "actors"."id")`,
};
type Fields = z.output<typeof createParticipantSchema>;

function findParticipant(db: AgentTraceDb | DbTransaction, id: string) {
  const row = db.select(summary).from(actors).where(eq(actors.id, id)).get();
  if (!row || row.type === "system") throw new DomainError(404, "PARTICIPANT_NOT_FOUND", "Participant not found.");
  return row;
}

function assignments(db: AgentTraceDb | DbTransaction, ids: string[]) {
  const result = new Map<string, Fields["memberships"]>();
  if (!ids.length) return result;
  for (const { actorId, ...entry } of db
    .select()
    .from(workspaceMembers)
    .where(inArray(workspaceMembers.actorId, ids))
    .orderBy(asc(workspaceMembers.workspaceId))
    .all()) {
    const list = result.get(actorId);
    if (list) list.push(entry);
    else result.set(actorId, [entry]);
  }
  return result;
}

function view(db: AgentTraceDb | DbTransaction, id: string) {
  return participantSchema.parse({ ...findParticipant(db, id), memberships: assignments(db, [id]).get(id) ?? [] });
}

function profile(
  tx: DbTransaction,
  type: Fields["type"],
  { ownerId, integration, identifier, description, avatar, name, memberships }: Omit<Fields, "type">,
) {
  if (ownerId && (type !== "agent" || findParticipant(tx, ownerId).type !== "human")) {
    throw new DomainError(400, "INVALID_PARTICIPANT_OWNER", "Select a human responsible for the agent.");
  }
  for (const { workspaceId } of memberships) getWorkspace(tx, workspaceId);
  return {
    ownerId,
    integration: type === "agent" ? integration : "",
    identifier,
    description,
    avatar: avatar ?? null,
    name,
  };
}

function audit(
  tx: DbTransaction,
  hostId: string,
  actorId: string,
  type: string,
  at: string,
  workspaceIds: Iterable<string>,
) {
  for (const workspaceId of new Set(workspaceIds)) {
    appendEvent(tx, { workspaceId, actorId: hostId, entityId: actorId, type, occurredAt: at, payload: {} });
  }
}

function revoke(tx: DbTransaction, hostId: string, actorId: string, at: string) {
  tx.update(agentCredentials)
    .set({ revokedAt: at, revokedBy: hostId })
    .where(and(eq(agentCredentials.actorId, actorId), isNull(agentCredentials.revokedAt)))
    .run();
}

function endSessions(tx: DbTransaction, hostId: string, actorId: string, at: string, workspaces?: string[]) {
  if (workspaces && !workspaces.length) return;
  const ended = tx
    .update(sessions)
    .set({ state: "ended", endedAt: at, revision: sql`${sessions.revision} + 1` })
    .where(
      and(
        eq(sessions.actorId, actorId),
        eq(sessions.state, "active"),
        workspaces ? inArray(sessions.workspaceId, workspaces) : undefined,
      ),
    )
    .returning()
    .all();
  for (const session of ended) {
    appendEvent(tx, {
      workspaceId: session.workspaceId,
      actorId: hostId,
      entityId: session.id,
      sessionId: session.id,
      type: "session.ended",
      occurredAt: at,
      payload: { revision: session.revision, reason: "participant_access_changed" },
    });
  }
}

export class Participants {
  constructor(private readonly db: AgentTraceDb) {}

  list(type: Fields["type"], { cursor, limit = 50 }: PageQuery) {
    return this.db.transaction((tx) => {
      const page = cursorPage(
        tx
          .select(summary)
          .from(actors)
          .where(and(eq(actors.type, type), cursor ? gt(actors.id, cursor) : undefined))
          .orderBy(asc(actors.id))
          .limit(limit + 1)
          .all(),
        limit,
      );
      const grants = assignments(
        tx,
        page.items.map(({ id }) => id),
      );
      return {
        ...page,
        items: page.items.map((row) => participantSchema.parse({ ...row, memberships: grants.get(row.id) ?? [] })),
      };
    });
  }

  get(id: string) {
    return this.db.transaction((tx) => view(tx, id));
  }

  create(host: Actor, input: Fields) {
    return this.db.transaction(
      (tx) => {
        const at = new Date().toISOString();
        const id = randomUUID();
        tx.insert(actors)
          .values({
            ...profile(tx, input.type, input),
            id,
            type: input.type,
            limitedToWorkspaces: true,
            createdAt: at,
            updatedAt: at,
          })
          .run();
        if (input.memberships.length)
          tx.insert(workspaceMembers)
            .values(input.memberships.map((entry) => ({ ...entry, actorId: id })))
            .run();
        audit(
          tx,
          host.id,
          id,
          "participant.created",
          at,
          input.memberships.map(({ workspaceId }) => workspaceId),
        );
        return view(tx, id);
      },
      { behavior: "immediate" },
    );
  }

  edit(host: Actor, id: string, input: z.output<typeof editParticipantSchema>) {
    return this.#change(host, id, input.revision, "participant.updated", (tx, current, at) => {
      const limited = current.type === "human" || input.limitedToWorkspaces;
      const fields = profile(tx, current.type, input);
      tx.update(actors)
        .set({ ...fields, limitedToWorkspaces: limited })
        .where(eq(actors.id, id))
        .run();
      tx.delete(workspaceMembers).where(eq(workspaceMembers.actorId, id)).run();
      if (input.memberships.length)
        tx.insert(workspaceMembers)
          .values(input.memberships.map((entry) => ({ ...entry, actorId: id })))
          .run();
      if (limited) {
        const writable = new Set(
          input.memberships.filter(({ role }) => role === "editor").map(({ workspaceId }) => workspaceId),
        );
        const revoked = tx
          .selectDistinct({ workspaceId: sessions.workspaceId })
          .from(sessions)
          .where(and(eq(sessions.actorId, id), eq(sessions.state, "active")))
          .all()
          .map(({ workspaceId }) => workspaceId)
          .filter((workspaceId) => !writable.has(workspaceId));
        endSessions(tx, host.id, id, at, revoked);
      }
    }).participant;
  }

  setActive(host: Actor, id: string, revision: number, active: boolean) {
    return this.#change(
      host,
      id,
      revision,
      active ? "participant.reactivated" : "participant.deactivated",
      (tx, _current, at) => {
        tx.update(actors)
          .set({ deactivatedAt: active ? null : at })
          .where(eq(actors.id, id))
          .run();
        if (!active) {
          revoke(tx, host.id, id, at);
          endSessions(tx, host.id, id, at);
        }
      },
    ).participant;
  }

  issue(host: Actor, id: string, revision: number) {
    const { participant, result: token } = this.#change(
      host,
      id,
      revision,
      "participant.credential_issued",
      (tx, current, at) => {
        if (current.deactivatedAt)
          throw new DomainError(409, "PARTICIPANT_INACTIVE", "Reactivate the participant first.");
        revoke(tx, host.id, id, at);
        return issueActorToken(tx, current, at);
      },
    );
    return { participant, token };
  }

  revoke(host: Actor, id: string, revision: number) {
    return this.#change(host, id, revision, "participant.credential_revoked", (tx, _current, at) => {
      revoke(tx, host.id, id, at);
    }).participant;
  }

  #change<T>(
    host: Actor,
    id: string,
    revision: number,
    type: string,
    change: (tx: DbTransaction, current: ReturnType<typeof view>, at: string) => T,
  ) {
    return this.db.transaction(
      (tx) => {
        const before = view(tx, id);
        if (before.isHost)
          throw new DomainError(403, "HOST_PROTECTED", "The local host is managed through its own credential.");
        checkRevision(before, revision);
        const at = new Date().toISOString();
        const result = change(tx, before, at);
        tx.update(actors)
          .set({ revision: revision + 1, updatedAt: at })
          .where(eq(actors.id, id))
          .run();
        const participant = view(tx, id);
        audit(
          tx,
          host.id,
          id,
          type,
          at,
          [...before.memberships, ...participant.memberships].map(({ workspaceId }) => workspaceId),
        );
        return { participant, result };
      },
      { behavior: "immediate" },
    );
  }
}
