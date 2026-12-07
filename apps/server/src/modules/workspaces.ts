import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { directoryBindingSchema, workspaceSchema } from "@agent-trace/contracts";
import type {
  Actor,
  CreateWorkspace,
  DirectoryBinding,
  EditWorkspace,
  ExecutionHost,
  PageQuery,
  Workspace,
  WorkspacePageQuery,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { bindings, executionHosts, sessions, workspaces } from "../infra/schema.js";
import { directoryAncestors, normalizeDirectory, normalizeRemoteDirectory } from "./directory.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { executionHostScope, localExecutionHost, requireExecutionHost } from "./execution-hosts.js";
import { createOnce } from "./idempotency.js";
import { cursorPage } from "./pages.js";
import { archiveTaskLeases } from "./task-leases.js";
import { workspaceRole, workspaceScope } from "./workspace-access.js";

const workspaceSummaryColumns = {
  id: workspaces.id,
  name: workspaces.name,
  revision: workspaces.revision,
  createdAt: workspaces.createdAt,
  updatedAt: workspaces.updatedAt,
  archivedAt: workspaces.archivedAt,
};

export function getWorkspace(db: AgentTraceDb | DbTransaction, id: string, activeOnly = false): Workspace {
  const workspace = db.select().from(workspaces).where(eq(workspaces.id, id)).get();
  if (!workspace) throw new DomainError(404, "WORKSPACE_NOT_FOUND", "Workspace not found.");
  if (activeOnly && workspace.archivedAt) {
    throw new DomainError(409, "WORKSPACE_ARCHIVED", "Restore the workspace before making changes.");
  }
  return workspace;
}

function bindingHostScope(actor: Actor) {
  if (actor.isHost) return;
  return sql`EXISTS (SELECT 1 FROM ${executionHosts} WHERE ${executionHosts.id} = ${bindings.hostId}
    AND ${executionHostScope(actor)})`;
}

function normalizeForHost(path: string, host: ExecutionHost) {
  return host.local ? normalizeDirectory(path) : normalizeRemoteDirectory(path, host.platform);
}

function getBinding(db: AgentTraceDb | DbTransaction, workspaceId: string, id: string, actor: Actor) {
  const binding = db
    .select()
    .from(bindings)
    .where(and(eq(bindings.workspaceId, workspaceId), eq(bindings.id, id), bindingHostScope(actor)))
    .get();
  if (!binding) throw new DomainError(404, "BINDING_NOT_FOUND", "Directory binding not found.");
  return binding;
}

export class Workspaces {
  constructor(private readonly db: AgentTraceDb) {}

  list({ cursor, limit = 50, status = "active" }: WorkspacePageQuery, actor?: Actor) {
    const rows = this.db
      .select(workspaceSummaryColumns)
      .from(workspaces)
      .where(
        and(
          status === "active"
            ? isNull(workspaces.archivedAt)
            : status === "archived"
              ? isNotNull(workspaces.archivedAt)
              : undefined,
          cursor ? gt(workspaces.id, cursor) : undefined,
          workspaceScope(actor),
        ),
      )
      .orderBy(asc(workspaces.id))
      .limit(limit + 1)
      .all();
    return cursorPage(rows, limit);
  }

  get(id: string, actor?: Actor) {
    const workspace = getWorkspace(this.db, id);
    return actor?.limitedToWorkspaces
      ? { ...workspace, canWrite: workspaceRole(this.db, actor, id) === "editor" }
      : workspace;
  }

  create(actorId: string, input: CreateWorkspace, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(
          tx,
          { actorId, scope: "workspaces", key, input },
          (value) => workspaceSchema.parse(value),
          () => {
            const id = randomUUID();
            const now = new Date().toISOString();
            const workspace = tx
              .insert(workspaces)
              .values({
                id,
                name: input.name,
                description: input.description ?? "",
                createdAt: now,
                updatedAt: now,
              })
              .returning()
              .get();
            appendEvent(tx, {
              type: "workspace.created",
              actorId,
              workspaceId: id,
              entityId: id,
              occurredAt: now,
              payload: { name: workspace.name, revision: workspace.revision },
            });
            return workspace;
          },
        ),
      { behavior: "immediate" },
    );
  }

  edit(actorId: string, id: string, input: EditWorkspace) {
    return this.db.transaction(
      (tx) => {
        checkRevision(getWorkspace(tx, id, true), input.revision);
        const now = new Date().toISOString();
        const workspace = tx
          .update(workspaces)
          .set({
            name: input.name,
            description: input.description,
            revision: input.revision + 1,
            updatedAt: now,
          })
          .where(eq(workspaces.id, id))
          .returning()
          .get();
        appendEvent(tx, {
          type: "workspace.updated",
          actorId,
          workspaceId: id,
          entityId: id,
          occurredAt: now,
          payload: { name: workspace.name, revision: workspace.revision },
        });
        return workspace;
      },
      { behavior: "immediate" },
    );
  }

  setArchived(actorId: string, id: string, revision: number, archive: boolean) {
    return this.db.transaction(
      (tx) => {
        const current = getWorkspace(tx, id);
        checkRevision(current, revision);
        if (Boolean(current.archivedAt) === archive) return current;

        const now = new Date().toISOString();
        if (archive) {
          archiveTaskLeases(tx, id, actorId, now);
          const ended = tx
            .update(sessions)
            .set({ state: "ended", endedAt: now, revision: sql`${sessions.revision} + 1` })
            .where(and(eq(sessions.workspaceId, id), eq(sessions.state, "active")))
            .returning({ id: sessions.id, revision: sessions.revision })
            .all();
          for (const session of ended) {
            appendEvent(tx, {
              type: "session.ended",
              actorId,
              workspaceId: id,
              entityId: session.id,
              sessionId: session.id,
              occurredAt: now,
              payload: { reason: "workspace_archived", revision: session.revision },
            });
          }
        }

        const workspace = tx
          .update(workspaces)
          .set({
            archivedAt: archive ? now : null,
            revision: revision + 1,
            updatedAt: now,
          })
          .where(eq(workspaces.id, id))
          .returning()
          .get();
        appendEvent(tx, {
          type: archive ? "workspace.archived" : "workspace.restored",
          actorId,
          workspaceId: id,
          entityId: id,
          occurredAt: now,
          payload: { revision: workspace.revision },
        });
        return workspace;
      },
      { behavior: "immediate" },
    );
  }

  resolve(input: string, actor: Actor, hostId?: string) {
    return this.db.transaction((tx) => {
      const host = hostId ? requireExecutionHost(tx, actor, hostId) : localExecutionHost(tx);
      const path = normalizeForHost(input, host);
      for (const ancestor of directoryAncestors(path, host.platform)) {
        const match = tx
          .select({ workspace: workspaceSummaryColumns, binding: bindings })
          .from(bindings)
          .innerJoin(workspaces, eq(workspaces.id, bindings.workspaceId))
          .where(
            and(
              eq(bindings.hostId, host.id),
              eq(bindings.path, ancestor),
              isNull(bindings.archivedAt),
              isNull(workspaces.archivedAt),
              workspaceScope(actor),
            ),
          )
          .get();
        if (match) return { ...match, match: ancestor === path ? ("exact" as const) : ("ancestor" as const) };
      }
      throw new DomainError(404, "WORKSPACE_NOT_BOUND", "No workspace is associated with this directory.");
    });
  }

  listBindings(workspaceId: string, { cursor, limit = 50 }: PageQuery, actor: Actor) {
    getWorkspace(this.db, workspaceId);
    const rows = this.db
      .select()
      .from(bindings)
      .where(
        and(
          eq(bindings.workspaceId, workspaceId),
          cursor ? gt(bindings.id, cursor) : undefined,
          bindingHostScope(actor),
        ),
      )
      .orderBy(asc(bindings.id))
      .limit(limit + 1)
      .all();
    return cursorPage(rows, limit);
  }

  getBinding(workspaceId: string, id: string, actor: Actor) {
    return getBinding(this.db, workspaceId, id, actor);
  }

  addBinding(actor: Actor, workspaceId: string, input: string, key?: string, hostId?: string): DirectoryBinding {
    return this.db.transaction(
      (tx) => {
        const host = hostId ? requireExecutionHost(tx, actor, hostId) : localExecutionHost(tx);
        const path = normalizeForHost(input, host);
        return createOnce(
          tx,
          { actorId: actor.id, scope: `bindings:${workspaceId}`, key, input: { path: input, hostId } },
          (value) => ({ hostId: host.id, ...directoryBindingSchema.parse(value) }),
          () => {
            getWorkspace(tx, workspaceId, true);
            ensurePathIsAvailable(tx, host.id, path);
            const id = randomUUID();
            const now = new Date().toISOString();
            const binding = tx
              .insert(bindings)
              .values({
                id,
                workspaceId,
                hostId: host.id,
                path,
                createdAt: now,
                updatedAt: now,
              })
              .returning()
              .get();
            appendEvent(tx, {
              type: "binding.created",
              actorId: actor.id,
              workspaceId,
              entityId: id,
              occurredAt: now,
              payload: { revision: binding.revision },
            });
            return binding;
          },
        );
      },
      { behavior: "immediate" },
    );
  }

  setBindingArchived(
    actor: Actor,
    workspaceId: string,
    id: string,
    revision: number,
    archive: boolean,
  ): DirectoryBinding {
    return this.db.transaction(
      (tx) => {
        getWorkspace(tx, workspaceId, true);
        const current = getBinding(tx, workspaceId, id, actor);
        checkRevision(current, revision);
        if (Boolean(current.archivedAt) === archive) return current;
        if (!archive) ensurePathIsAvailable(tx, current.hostId, current.path);

        const now = new Date().toISOString();
        const binding = tx
          .update(bindings)
          .set({
            archivedAt: archive ? now : null,
            updatedAt: now,
            revision: revision + 1,
          })
          .where(eq(bindings.id, current.id))
          .returning()
          .get();
        appendEvent(tx, {
          type: archive ? "binding.archived" : "binding.restored",
          actorId: actor.id,
          workspaceId,
          entityId: id,
          occurredAt: now,
          payload: { revision: binding.revision },
        });
        return binding;
      },
      { behavior: "immediate" },
    );
  }
}

function ensurePathIsAvailable(tx: DbTransaction, hostId: string, path: string) {
  if (
    tx
      .select({ id: bindings.id })
      .from(bindings)
      .where(and(eq(bindings.hostId, hostId), eq(bindings.path, path), isNull(bindings.archivedAt)))
      .get()
  ) {
    throw new DomainError(409, "DIRECTORY_ALREADY_BOUND", "This directory already has an active workspace binding.");
  }
}
