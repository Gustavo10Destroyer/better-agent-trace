import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import type { Actor } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, workspaceMembers, workspaces } from "../infra/schema.js";
import { DomainError } from "./errors.js";

export function workspaceScope(actor?: Actor) {
  if (!actor?.limitedToWorkspaces) return;
  return sql`EXISTS (SELECT 1 FROM ${workspaceMembers}
    WHERE ${workspaceMembers.actorId} = ${actor.id} AND ${workspaceMembers.workspaceId} = ${workspaces.id})`;
}

export function workspaceRole(db: AgentTraceDb | DbTransaction, actor: Actor, workspaceId: string) {
  if (!actor.limitedToWorkspaces) return "editor";
  return db
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.actorId, actor.id), eq(workspaceMembers.workspaceId, workspaceId)))
    .get()?.role;
}

export function requireWorkspaceAccess(
  db: AgentTraceDb | DbTransaction,
  actor: Actor,
  workspaceId: string,
  write = false,
) {
  const role = workspaceRole(db, actor, workspaceId);
  if (!role) throw new DomainError(404, "WORKSPACE_NOT_FOUND", "Workspace not found.");
  if (write && role !== "editor") throw new DomainError(403, "WORKSPACE_READ_ONLY", "This workspace is read-only.");
  return role;
}

export function eligibleWorkspaceParticipant(workspaceId: string) {
  return and(
    isNull(actors.deactivatedAt),
    ne(actors.type, "system"),
    or(
      eq(actors.limitedToWorkspaces, false),
      sql`EXISTS (SELECT 1 FROM ${workspaceMembers}
        WHERE ${workspaceMembers.actorId} = ${actors.id} AND ${workspaceMembers.workspaceId} = ${workspaceId})`,
    ),
  );
}
