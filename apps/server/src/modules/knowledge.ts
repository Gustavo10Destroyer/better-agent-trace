import { randomUUID } from "node:crypto";
import { and, desc, eq, getTableColumns, isNotNull, isNull, lt, or } from "drizzle-orm";
import { checkpointSchema, traceSchema } from "@agent-trace/contracts";
import type {
  Actor,
  CheckpointPageQuery,
  CreateCheckpoint,
  CreateTrace,
  EditTrace,
  Reference,
  TracePageQuery,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, checkpoints, traceEntries, traceRevisions } from "../infra/schema.js";
import { checkRevision, DomainError } from "./errors.js";
import { appendEvent, latestSequence } from "./events.js";
import { createOnce } from "./idempotency.js";
import { containsText, resolveReferences } from "./knowledge-references.js";
import { can } from "./permissions.js";
import { assertSessionOwner } from "./sessions.js";
import { getWorkspace } from "./workspaces.js";

type Connection = AgentTraceDb | DbTransaction;
const traceSummary = {
  id: traceEntries.id,
  workspaceId: traceEntries.workspaceId,
  actorId: traceEntries.actorId,
  sessionId: traceEntries.sessionId,
  createdSequence: traceEntries.createdSequence,
  kind: traceEntries.kind,
  title: traceEntries.title,
  revision: traceEntries.revision,
  createdAt: traceEntries.createdAt,
  updatedAt: traceEntries.updatedAt,
  archivedAt: traceEntries.archivedAt,
};

const checkpointSummary = {
  id: checkpoints.id,
  workspaceId: checkpoints.workspaceId,
  actorId: checkpoints.actorId,
  sessionId: checkpoints.sessionId,
  createdSequence: checkpoints.createdSequence,
  objective: checkpoints.objective,
  createdAt: checkpoints.createdAt,
  version: checkpoints.version,
};

function sequencePage<T>(rows: T[], limit: number, cursor: (row: T) => number) {
  return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? cursor(rows[limit - 1]!) : null };
}
function traceById(db: Connection, workspaceId: string, id: string) {
  const row = db
    .select({ ...getTableColumns(traceEntries), actorName: actors.name })
    .from(traceEntries)
    .innerJoin(actors, eq(actors.id, traceEntries.actorId))
    .where(and(eq(traceEntries.workspaceId, workspaceId), eq(traceEntries.id, id)))
    .get();
  if (!row) throw new DomainError(404, "TRACE_NOT_FOUND", "Trace entry not found in this workspace.");
  return row;
}
function traceDetail(db: Connection, row: ReturnType<typeof traceById>) {
  return traceSchema.parse({ ...row, referenceViews: resolveReferences(db, row.workspaceId, row.references) });
}
function recordTraceRevision(tx: DbTransaction, row: typeof traceEntries.$inferSelect, editorId: string) {
  const { id, revision, kind, title, body, references, archivedAt, updatedAt } = row;
  tx.insert(traceRevisions)
    .values({
      traceId: id,
      revision,
      editorId,
      kind,
      title,
      body,
      references,
      archivedAt,
      recordedAt: updatedAt,
    })
    .run();
}
function validateReferences(tx: DbTransaction, workspaceId: string, refs: Reference[], traceId?: string) {
  if (
    new Set(refs.map(({ kind, id }) => `${kind}:${id}`)).size !== refs.length ||
    refs.some(({ kind, id }) => kind === "trace" && id === traceId)
  ) {
    throw new DomainError(400, "INVALID_REFERENCE", "References must be distinct and cannot link to the same trace.");
  }
  return resolveReferences(tx, workspaceId, refs);
}

export class Knowledge {
  constructor(private readonly db: AgentTraceDb) {}

  traces(
    workspaceId: string,
    { before, limit = 25, status = "active", actorId, sessionId, kind, search }: TracePageQuery,
  ) {
    getWorkspace(this.db, workspaceId);
    const rows = this.db
      .select({ ...traceSummary, actorName: actors.name })
      .from(traceEntries)
      .innerJoin(actors, eq(actors.id, traceEntries.actorId))
      .where(
        and(
          eq(traceEntries.workspaceId, workspaceId),
          status === "active"
            ? isNull(traceEntries.archivedAt)
            : status === "archived"
              ? isNotNull(traceEntries.archivedAt)
              : undefined,
          before ? lt(traceEntries.createdSequence, before) : undefined,
          actorId ? eq(traceEntries.actorId, actorId) : undefined,
          sessionId ? eq(traceEntries.sessionId, sessionId) : undefined,
          kind ? eq(traceEntries.kind, kind) : undefined,
          or(containsText(traceEntries.title, search), containsText(traceEntries.body, search)),
        ),
      )
      .orderBy(desc(traceEntries.createdSequence))
      .limit(limit + 1)
      .all();
    return sequencePage(rows, limit, (row) => row.createdSequence);
  }

  trace(workspaceId: string, id: string) {
    return this.db.transaction((tx) => traceDetail(tx, traceById(tx, workspaceId, id)));
  }

  revisions(workspaceId: string, id: string, before: number | undefined, limit: number) {
    return this.db.transaction((tx) => {
      traceById(tx, workspaceId, id);
      const rows = tx
        .select({ ...getTableColumns(traceRevisions), editorName: actors.name })
        .from(traceRevisions)
        .innerJoin(actors, eq(actors.id, traceRevisions.editorId))
        .where(and(eq(traceRevisions.traceId, id), before ? lt(traceRevisions.revision, before) : undefined))
        .orderBy(desc(traceRevisions.revision))
        .limit(limit + 1)
        .all();
      const page = sequencePage(rows, limit, (row) => row.revision);
      return {
        ...page,
        items: page.items.map((row) => ({
          ...row,
          referenceViews: resolveReferences(tx, workspaceId, row.references),
        })),
      };
    });
  }

  createTrace(actor: Actor, workspaceId: string, input: CreateTrace, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(tx, { actorId: actor.id, scope: `timeline:${workspaceId}`, key, input }, traceSchema.parse, () => {
          getWorkspace(tx, workspaceId, true);
          assertSessionOwner(tx, workspaceId, actor.id, input.sessionId);
          const references = input.references ?? [];
          const referenceViews = validateReferences(tx, workspaceId, references);
          const at = new Date().toISOString();
          const row = tx
            .insert(traceEntries)
            .values({
              ...input,
              references,
              id: randomUUID(),
              workspaceId,
              actorId: actor.id,
              createdAt: at,
              updatedAt: at,
              createdSequence: latestSequence(tx, workspaceId) + 1,
              revision: 1,
            })
            .returning()
            .get();
          recordTraceRevision(tx, row, actor.id);
          appendEvent(tx, {
            actorId: actor.id,
            workspaceId,
            entityId: row.id,
            type: "trace.created",
            occurredAt: at,
            ...(input.sessionId ? { sessionId: input.sessionId } : {}),
            payload: { revision: 1, kind: row.kind },
          });
          return traceSchema.parse({ ...row, actorName: actor.name, referenceViews });
        }),
      { behavior: "immediate" },
    );
  }

  editTrace(actor: Actor, workspaceId: string, id: string, input: EditTrace) {
    const { revision, ...changes } = input;
    return this.changeTrace(actor, workspaceId, id, revision, "updated", (tx, row) => {
      if (row.archivedAt) throw new DomainError(409, "TRACE_ARCHIVED", "Restore this entry before editing it.");
      validateReferences(tx, workspaceId, changes.references, id);
      return changes;
    });
  }

  archiveTrace(actor: Actor, workspaceId: string, id: string, revision: number, archived: boolean) {
    return this.changeTrace(actor, workspaceId, id, revision, archived ? "archived" : "restored", (_tx, row, at) =>
      Boolean(row.archivedAt) === archived ? undefined : { archivedAt: archived ? at : null },
    );
  }

  private changeTrace(
    actor: Actor,
    workspaceId: string,
    id: string,
    revision: number,
    action: string,
    update: (
      tx: DbTransaction,
      row: ReturnType<typeof traceById>,
      at: string,
    ) => Partial<typeof traceEntries.$inferInsert> | undefined,
  ) {
    return this.db.transaction(
      (tx) => {
        getWorkspace(tx, workspaceId, true);
        const current = traceById(tx, workspaceId, id);
        if (!can(actor, "moderate") && current.actorId !== actor.id)
          throw new DomainError(
            403,
            "TRACE_AUTHOR_REQUIRED",
            "Only the author or the local host may change this entry.",
          );
        checkRevision(current, revision);
        const at = new Date().toISOString();
        const changes = update(tx, current, at);
        if (!changes) return traceDetail(tx, current);
        const row = tx
          .update(traceEntries)
          .set({ ...changes, revision: revision + 1, updatedAt: at })
          .where(eq(traceEntries.id, id))
          .returning()
          .get();
        recordTraceRevision(tx, row, actor.id);
        appendEvent(tx, {
          actorId: actor.id,
          workspaceId,
          entityId: id,
          type: `trace.${action}`,
          occurredAt: at,
          payload: { revision: row.revision, kind: row.kind },
        });
        return traceDetail(tx, { ...row, actorName: current.actorName });
      },
      { behavior: "immediate" },
    );
  }

  checkpoints(workspaceId: string, { before, limit = 25, actorId, sessionId }: CheckpointPageQuery) {
    getWorkspace(this.db, workspaceId);
    const rows = this.db
      .select({ ...checkpointSummary, actorName: actors.name })
      .from(checkpoints)
      .innerJoin(actors, eq(actors.id, checkpoints.actorId))
      .where(this.checkpointFilters(workspaceId, { before, actorId, sessionId }))
      .orderBy(desc(checkpoints.createdSequence))
      .limit(limit + 1)
      .all();
    return sequencePage(rows, limit, (row) => row.createdSequence);
  }

  checkpoint(workspaceId: string, id: string) {
    const row = this.getCheckpoint(workspaceId, eq(checkpoints.id, id));
    if (!row) throw new DomainError(404, "CHECKPOINT_NOT_FOUND", "Checkpoint not found in this workspace.");
    return row;
  }

  latestCheckpoint(workspaceId: string, filter: Pick<CheckpointPageQuery, "actorId" | "sessionId">) {
    return this.getCheckpoint(workspaceId, this.checkpointFilters(workspaceId, filter));
  }

  private checkpointFilters(workspaceId: string, { before, actorId, sessionId }: CheckpointPageQuery) {
    return and(
      eq(checkpoints.workspaceId, workspaceId),
      before ? lt(checkpoints.createdSequence, before) : undefined,
      actorId ? eq(checkpoints.actorId, actorId) : undefined,
      sessionId ? eq(checkpoints.sessionId, sessionId) : undefined,
    );
  }

  private getCheckpoint(workspaceId: string, extra: ReturnType<typeof and>) {
    return this.db.transaction((tx) => {
      getWorkspace(tx, workspaceId);
      const row = tx
        .select({ ...getTableColumns(checkpoints), actorName: actors.name })
        .from(checkpoints)
        .innerJoin(actors, eq(actors.id, checkpoints.actorId))
        .where(and(eq(checkpoints.workspaceId, workspaceId), extra))
        .orderBy(desc(checkpoints.createdSequence))
        .get();
      return row
        ? checkpointSchema.parse({ ...row, referenceViews: resolveReferences(tx, workspaceId, row.references) })
        : null;
    });
  }

  createCheckpoint(actor: Actor, workspaceId: string, input: CreateCheckpoint, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(
          tx,
          { actorId: actor.id, scope: `checkpoints:${workspaceId}`, key, input },
          checkpointSchema.parse,
          () => {
            getWorkspace(tx, workspaceId, true);
            assertSessionOwner(tx, workspaceId, actor.id, input.sessionId);
            const references = input.references ?? [];
            const referenceViews = validateReferences(tx, workspaceId, references);
            const createdAt = new Date().toISOString();
            const row = tx
              .insert(checkpoints)
              .values({
                ...input,
                id: randomUUID(),
                workspaceId,
                actorId: actor.id,
                references,
                version: 1,
                createdAt,
                nextSteps: input.nextSteps ?? "",
                blockers: input.blockers ?? "",
                createdSequence: latestSequence(tx, workspaceId) + 1,
              })
              .returning()
              .get();
            appendEvent(tx, {
              actorId: actor.id,
              workspaceId,
              entityId: row.id,
              type: "checkpoint.created",
              occurredAt: createdAt,
              ...(input.sessionId ? { sessionId: input.sessionId } : {}),
              payload: { version: row.version },
            });
            return checkpointSchema.parse({ ...row, referenceViews, actorName: actor.name });
          },
        ),
      { behavior: "immediate" },
    );
  }
}
