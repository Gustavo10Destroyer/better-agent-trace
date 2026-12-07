import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, ne } from "drizzle-orm";
import type {
  Actor,
  GitContextConflicts,
  GitContextQuery,
  ReportGitContext,
  ReservationResource,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import {
  cardTasks,
  coordinationRepositories,
  gitCoordinationContexts,
  resourceReservations,
  sessions,
} from "../infra/schema.js";
import { requireWorkspaceCard } from "./card-scope.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { cursorPage } from "./pages.js";
import { normalizeReservationKey, overlapsResource } from "./reservation-keys.js";
import { validReservation } from "./reservations.js";
import { assertSessionOwner } from "./sessions.js";
import { requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

const contexts = gitCoordinationContexts;
type Context = typeof contexts.$inferSelect;

function pathsFor(context: Pick<Context, "repositoryId" | "git">): ReservationResource[] {
  return context.git.changedPaths.map((key) => ({ kind: "file", repositoryId: context.repositoryId, key }));
}

function requireRepository(tx: DbTransaction, workspaceId: string, repositoryId: string) {
  const repository = tx
    .select()
    .from(coordinationRepositories)
    .where(and(eq(coordinationRepositories.id, repositoryId), eq(coordinationRepositories.workspaceId, workspaceId)))
    .get();
  if (!repository) throw new DomainError(404, "REPOSITORY_NOT_FOUND", "Repository not found in this workspace.");
  return repository;
}

export class GitContexts {
  constructor(private readonly db: AgentTraceDb) {}

  report(actor: Actor, workspaceId: string, { sessionId, repositoryId, cardId, revision, git }: ReportGitContext) {
    return this.db.transaction(
      (tx) => {
        requireWorkspaceAccess(tx, actor, workspaceId, true);
        getWorkspace(tx, workspaceId, true);
        const session = assertSessionOwner(tx, workspaceId, actor.id, sessionId, true)!;
        const repo = requireRepository(tx, workspaceId, repositoryId);
        if (cardId) {
          requireWorkspaceCard(tx, workspaceId, cardId, true);
          const task = tx
            .select({ id: cardTasks.cardId })
            .from(cardTasks)
            .where(and(eq(cardTasks.workspaceId, workspaceId), eq(cardTasks.cardId, cardId)))
            .get();
          if (!task) throw new DomainError(404, "TASK_NOT_FOUND", "Operational task not found in this workspace.");
        }
        const changedPaths = [
          ...new Set(pathsFor({ repositoryId, git }).map((path) => normalizeReservationKey(path, repo.pathCase).key)),
        ].sort();
        const normalized = { ...git, changedPaths };
        const existing = tx
          .select()
          .from(contexts)
          .where(and(eq(contexts.sessionId, sessionId), eq(contexts.repositoryId, repositoryId)))
          .get();
        checkRevision({ revision: existing?.revision ?? 0 }, revision);
        if (
          existing &&
          existing.cardId === (cardId ?? null) &&
          JSON.stringify(existing.git) === JSON.stringify(normalized)
        ) {
          return existing;
        }
        const updatedAt = new Date().toISOString();
        const details = { cardId: cardId ?? null, git: normalized, revision: revision + 1, updatedAt };
        const result = existing
          ? tx.update(contexts).set(details).where(eq(contexts.id, existing.id)).returning().get()
          : tx
              .insert(contexts)
              .values({
                ...details,
                id: randomUUID(),
                workspaceId,
                repositoryId,
                sessionId,
                actorId: actor.id,
                hostId: session.hostId,
              })
              .returning()
              .get();
        appendEvent(tx, {
          workspaceId,
          actorId: actor.id,
          sessionId,
          type: "git.context_updated",
          entityId: result.id,
          occurredAt: updatedAt,
          payload: { repositoryId, cardId: result.cardId, paths: changedPaths.length },
        });
        return result;
      },
      { behavior: "immediate" },
    );
  }

  list(actor: Actor, workspaceId: string, { repositoryId, cursor, limit = 50 }: GitContextQuery) {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      if (repositoryId) requireRepository(tx, workspaceId, repositoryId);
      return cursorPage(
        tx
          .select()
          .from(contexts)
          .where(
            and(
              eq(contexts.workspaceId, workspaceId),
              repositoryId ? eq(contexts.repositoryId, repositoryId) : undefined,
              cursor ? gt(contexts.id, cursor) : undefined,
            ),
          )
          .orderBy(asc(contexts.id))
          .limit(limit + 1)
          .all(),
        limit,
      );
    });
  }

  conflicts(actor: Actor, workspaceId: string, id: string): GitContextConflicts {
    return this.db.transaction((tx) => {
      requireWorkspaceAccess(tx, actor, workspaceId);
      getWorkspace(tx, workspaceId);
      const context = tx
        .select()
        .from(contexts)
        .where(and(eq(contexts.id, id), eq(contexts.workspaceId, workspaceId)))
        .get();
      if (!context) throw new DomainError(404, "GIT_CONTEXT_NOT_FOUND", "Git context not found in this workspace.");
      const worktrees = tx
        .select({ id: contexts.id, actorId: contexts.actorId, git: contexts.git })
        .from(contexts)
        .innerJoin(sessions, eq(contexts.sessionId, sessions.id))
        .where(
          and(
            eq(contexts.repositoryId, context.repositoryId),
            eq(contexts.workspaceId, workspaceId),
            eq(sessions.state, "active"),
            ne(contexts.id, id),
          ),
        )
        .orderBy(asc(contexts.id))
        .all();
      const conflicts: GitContextConflicts["items"] = [];
      const changed = new Set(context.git.changedPaths);
      for (const worktree of worktrees) {
        const paths = worktree.git.changedPaths.filter((path) => changed.has(path));
        if (!paths.length) continue;
        if (conflicts.length === 100) return { items: conflicts, truncated: true };
        conflicts.push({ kind: "worktree", id: worktree.id, actorId: worktree.actorId, paths });
      }
      const at = new Date().toISOString();
      const fileKeys = pathsFor(context);
      const leases = tx
        .select()
        .from(resourceReservations)
        .where(and(eq(resourceReservations.workspaceId, workspaceId), validReservation(at)))
        .orderBy(asc(resourceReservations.id))
        .all();
      for (const lease of leases) {
        if (lease.sessionId === context.sessionId) continue;
        const paths = fileKeys
          .filter((path) => lease.resources.some((reserved) => overlapsResource(path, reserved)))
          .map(({ key }) => key);
        if (!paths.length) continue;
        if (conflicts.length === 100) return { items: conflicts, truncated: true };
        conflicts.push({ kind: "reservation", id: lease.id, actorId: lease.actorId, paths, mode: lease.mode });
      }
      return { items: conflicts, truncated: false };
    });
  }
}
