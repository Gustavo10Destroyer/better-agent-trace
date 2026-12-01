import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { artifactSchema } from "@agent-trace/contracts";
import type {
  Actor,
  ArtifactPageQuery,
  CreateArtifact,
  Reference,
  ReferencePageQuery,
  ReferenceView,
} from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { artifacts, cardArtifacts, kanbanItems, traceEntries } from "../infra/schema.js";
import { DomainError } from "./errors.js";
import { appendEvent } from "./events.js";
import { createOnce } from "./idempotency.js";
import { cursorPage } from "./pages.js";
import { getWorkspace } from "./workspaces.js";

type Connection = AgentTraceDb | DbTransaction;
const lists = alias(kanbanItems, "reference_lists");
const boards = alias(kanbanItems, "reference_boards");

export function containsText(column: SQLWrapper, query: string | undefined) {
  return query ? sql`instr(fold_text(${column}), fold_text(${query})) > 0` : undefined;
}

function cards(db: Connection) {
  return db
    .select({
      id: kanbanItems.id,
      title: kanbanItems.title,
      boardId: boards.id,
      boardTitle: boards.title,
      archived:
        sql<boolean>`(${kanbanItems.archivedAt} IS NOT NULL OR ${lists.archivedAt} IS NOT NULL OR ${boards.archivedAt} IS NOT NULL)`.mapWith(
          Boolean,
        ),
    })
    .from(kanbanItems)
    .innerJoin(lists, eq(kanbanItems.parentId, lists.id))
    .innerJoin(boards, eq(lists.parentId, boards.id));
}

function traceRows(db: Connection) {
  return db
    .select({
      id: traceEntries.id,
      title: traceEntries.title,
      archived: sql<boolean>`${traceEntries.archivedAt} IS NOT NULL`.mapWith(Boolean),
    })
    .from(traceEntries);
}

function artifactRows(db: Connection) {
  return db.select({ id: artifacts.id, title: artifacts.title }).from(artifacts);
}

export function resolveReferences(db: Connection, workspaceId: string, refs: Reference[]): ReferenceView[] {
  const views = new Map<string, ReferenceView>();
  for (const kind of ["card", "trace", "artifact"] as const) {
    const ids = refs.filter((ref) => ref.kind === kind).map(({ id }) => id);
    if (!ids.length) continue;
    const rows =
      kind === "card"
        ? cards(db)
            .where(
              and(eq(kanbanItems.workspaceId, workspaceId), eq(kanbanItems.kind, "card"), inArray(kanbanItems.id, ids)),
            )
            .all()
        : kind === "trace"
          ? traceRows(db)
              .where(and(eq(traceEntries.workspaceId, workspaceId), inArray(traceEntries.id, ids)))
              .all()
          : artifactRows(db)
              .where(and(eq(artifacts.workspaceId, workspaceId), inArray(artifacts.id, ids)))
              .all();
    for (const row of rows) views.set(`${kind}:${row.id}`, { archived: false, ...row, kind });
  }
  return refs.map((ref) => {
    const view = views.get(`${ref.kind}:${ref.id}`);
    if (!view) throw new DomainError(404, "REFERENCE_NOT_FOUND", "The reference is unavailable in this workspace.");
    return view;
  });
}

const artifactSummary = {
  id: artifacts.id,
  workspaceId: artifacts.workspaceId,
  actorId: artifacts.actorId,
  namespace: artifacts.namespace,
  type: artifacts.type,
  externalId: artifacts.externalId,
  title: artifacts.title,
  metadataVersion: artifacts.metadataVersion,
  createdAt: artifacts.createdAt,
};

export class KnowledgeReferences {
  constructor(private readonly db: AgentTraceDb) {}

  list(workspaceId: string, { kind, search, cursor, limit = 50 }: ReferencePageQuery) {
    getWorkspace(this.db, workspaceId);
    const after = (column: typeof kanbanItems.id | typeof traceEntries.id | typeof artifacts.id) =>
      cursor ? gt(column, cursor) : undefined;
    const rows =
      kind === "card"
        ? cards(this.db)
            .where(
              and(
                eq(kanbanItems.workspaceId, workspaceId),
                eq(kanbanItems.kind, "card"),
                isNull(kanbanItems.archivedAt),
                isNull(lists.archivedAt),
                isNull(boards.archivedAt),
                after(kanbanItems.id),
                containsText(kanbanItems.title, search),
              ),
            )
            .orderBy(asc(kanbanItems.id))
            .limit(limit + 1)
            .all()
        : kind === "trace"
          ? traceRows(this.db)
              .where(
                and(
                  eq(traceEntries.workspaceId, workspaceId),
                  isNull(traceEntries.archivedAt),
                  after(traceEntries.id),
                  containsText(traceEntries.title, search),
                ),
              )
              .orderBy(asc(traceEntries.id))
              .limit(limit + 1)
              .all()
          : artifactRows(this.db)
              .where(
                and(
                  eq(artifacts.workspaceId, workspaceId),
                  after(artifacts.id),
                  or(containsText(artifacts.title, search), containsText(artifacts.externalId, search)),
                ),
              )
              .orderBy(asc(artifacts.id))
              .limit(limit + 1)
              .all();
    return cursorPage(
      rows.map((row) => ({ archived: false, ...row, kind })),
      limit,
    );
  }

  artifact(workspaceId: string, id: string) {
    getWorkspace(this.db, workspaceId);
    const row = this.db
      .select()
      .from(artifacts)
      .where(and(eq(artifacts.workspaceId, workspaceId), eq(artifacts.id, id)))
      .get();
    if (!row) throw new DomainError(404, "ARTIFACT_NOT_FOUND", "Artifact not found in this workspace.");
    return artifactSchema.parse(row);
  }

  artifacts(workspaceId: string, { cursor, limit = 50, namespace, type }: ArtifactPageQuery) {
    getWorkspace(this.db, workspaceId);
    return cursorPage(
      this.db
        .select(artifactSummary)
        .from(artifacts)
        .where(
          and(
            eq(artifacts.workspaceId, workspaceId),
            cursor ? gt(artifacts.id, cursor) : undefined,
            namespace ? eq(artifacts.namespace, namespace) : undefined,
            type ? eq(artifacts.type, type) : undefined,
          ),
        )
        .orderBy(asc(artifacts.id))
        .limit(limit + 1)
        .all(),
      limit,
    );
  }

  createArtifact(actor: Actor, workspaceId: string, input: CreateArtifact, key?: string) {
    return this.db.transaction(
      (tx) =>
        createOnce(
          tx,
          { actorId: actor.id, scope: `artifacts:${workspaceId}`, key, input },
          artifactSchema.parse,
          () => {
            getWorkspace(tx, workspaceId, true);
            const createdAt = new Date().toISOString();
            const artifact = tx
              .insert(artifacts)
              .values({
                ...input,
                metadataVersion: input.metadataVersion ?? 1,
                metadata: input.metadata ?? {},
                id: randomUUID(),
                workspaceId,
                actorId: actor.id,
                createdAt,
              })
              .onConflictDoNothing()
              .returning()
              .get();
            if (!artifact) throw new DomainError(409, "ARTIFACT_EXISTS", "This artifact version already exists.");
            appendEvent(tx, {
              actorId: actor.id,
              workspaceId,
              entityId: artifact.id,
              type: "artifact.created",
              occurredAt: createdAt,
              payload: {},
            });
            return artifactSchema.parse(artifact);
          },
        ),
      { behavior: "immediate" },
    );
  }
}

export function setCardArtifact(
  tx: DbTransaction,
  workspaceId: string,
  cardId: string,
  artifactId: string,
  selected: boolean,
) {
  resolveReferences(tx, workspaceId, [{ kind: "artifact", id: artifactId }]);
  if (selected) {
    tx.insert(cardArtifacts).values({ workspaceId, cardId, artifactId }).onConflictDoNothing().run();
  } else {
    tx.delete(cardArtifacts)
      .where(and(eq(cardArtifacts.cardId, cardId), eq(cardArtifacts.artifactId, artifactId)))
      .run();
  }
}
