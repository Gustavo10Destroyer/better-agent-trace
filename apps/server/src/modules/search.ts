import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Actor, SearchResult, searchQuerySchema } from "@agent-trace/contracts";
import type { AgentTraceDb } from "../infra/database.js";
import { requireBoard } from "./card-scope.js";
import { getWorkspace } from "./workspaces.js";
import { DomainError } from "./errors.js";
import { workspaces } from "../infra/schema.js";
import { requireWorkspaceAccess, workspaceScope } from "./workspace-access.js";

type Row = Omit<SearchResult, "archived" | "workspaceArchived" | "completed"> & {
  archived: 0 | 1;
  workspaceArchived: 0 | 1;
  completed: 0 | 1 | null;
  score: number;
};

export class Search {
  constructor(private readonly db: AgentTraceDb) {}

  run(
    {
      q,
      workspaceId,
      boardId,
      status = "active",
      kind,
      completion,
      cursor,
      limit = 20,
    }: z.output<typeof searchQuerySchema>,
    actor?: Actor,
  ) {
    if (workspaceId && actor) requireWorkspaceAccess(this.db, actor, workspaceId);
    if (workspaceId) getWorkspace(this.db, workspaceId);
    if (boardId) {
      if (!workspaceId) throw new DomainError(400, "SEARCH_BOARD_SCOPE", "Supply a workspace when filtering by board.");
      requireBoard(this.db, { workspaceId, boardId });
    }
    const term = sql`fold_text(${q})`;
    const [score, id] = cursor?.split(".") ?? [];
    const visible = and(workspaceId ? eq(workspaces.id, workspaceId) : undefined, workspaceScope(actor));
    const rows = this.db.all<Row>(sql`
      WITH scope AS (
        SELECT id, name, "archivedAt" IS NOT NULL AS archived
        FROM workspaces
        ${visible ? sql`WHERE ${visible}` : sql``}
      ),
      catalog AS (
        SELECT id, "workspaceId", title, kind, "parentId", "archivedAt" IS NOT NULL AS archived, completed
        FROM kanban_items
        WHERE "workspaceId" IN (SELECT id FROM scope)
      ),
      documents(id, "workspaceId", title, kind, "boardId", "boardTitle", "listId", archived, completed, "bodyMatch") AS (
        SELECT s.id, s.id, s.name, 'workspace', NULL, NULL, NULL, 0, NULL,
               instr(fold_text(w.description), ${term}) > 0
        FROM scope s JOIN workspaces w ON w.id = s.id
        UNION ALL
        SELECT b.id, b."workspaceId", b.title, 'board', b.id, b.title, NULL, b.archived, NULL, 0
        FROM catalog b WHERE b.kind = 'board'
        UNION ALL
        SELECT l.id, l."workspaceId", l.title, 'list', b.id, b.title, l.id, l.archived OR b.archived, NULL, 0
        FROM catalog l JOIN catalog b ON b.id = l."parentId" WHERE l.kind = 'list'
        UNION ALL
        SELECT c.id, c."workspaceId", c.title, 'card', b.id, b.title, l.id, c.archived OR l.archived OR b.archived,
               c.completed, (
                 EXISTS (
                   SELECT 1 FROM card_profiles p
                   WHERE p."cardId" = c.id AND instr(fold_text(description_text(p.description)), ${term}) > 0
                 ) OR EXISTS (
                   SELECT 1 FROM card_comments cm
                   WHERE cm."cardId" = c.id AND cm."archivedAt" IS NULL AND instr(fold_text(cm.body), ${term}) > 0
                 ) OR EXISTS (
                   SELECT 1 FROM card_labels cl JOIN board_catalog d ON d.id = cl."labelId"
                   WHERE cl."cardId" = c.id AND d."archivedAt" IS NULL
                         AND instr(fold_text(json_extract(d.definition, '$.title')), ${term}) > 0
                 ) OR EXISTS (
                   SELECT 1 FROM card_checklists ck LEFT JOIN checklist_items i
                           ON i."checklistId" = ck.id AND i."archivedAt" IS NULL
                   WHERE ck."cardId" = c.id AND ck."archivedAt" IS NULL
                         AND (instr(fold_text(ck.title), ${term}) > 0 OR instr(fold_text(i.title), ${term}) > 0)
                 )
               )
        FROM catalog c JOIN catalog l ON l.id = c."parentId" JOIN catalog b ON b.id = l."parentId"
        WHERE c.kind = 'card'
        UNION ALL
        SELECT id, "workspaceId", title, 'trace', NULL, NULL, NULL, "archivedAt" IS NOT NULL, NULL,
               instr(fold_text(body), ${term}) > 0
        FROM trace_entries WHERE "workspaceId" IN (SELECT id FROM scope)
        UNION ALL
        SELECT id, "workspaceId", objective, 'checkpoint', NULL, NULL, NULL, 0, NULL,
               instr(fold_text("currentStatus" || ' ' || "nextSteps" || ' ' || blockers), ${term}) > 0
        FROM checkpoints WHERE "workspaceId" IN (SELECT id FROM scope)
        UNION ALL
        SELECT id, "workspaceId", title, 'artifact', NULL, NULL, NULL, 0, NULL,
               instr(fold_text("externalId" || ' ' || namespace || ' ' || type), ${term}) > 0
        FROM artifacts WHERE "workspaceId" IN (SELECT id FROM scope)
        UNION ALL
        SELECT id, "workspaceId", title, 'template', NULL, NULL, NULL, "archivedAt" IS NOT NULL, NULL, 0
        FROM templates WHERE "workspaceId" IN (SELECT id FROM scope)
      ),
      hits AS (
        SELECT d.id, d."workspaceId", s.name AS "workspaceTitle", s.archived AS "workspaceArchived",
               d.title, d.kind, d."boardId", d."boardTitle", d."listId",
               d.archived OR s.archived AS archived, d.completed,
               CASE WHEN fold_text(d.title) = ${term} THEN 0
                    WHEN instr(fold_text(d.title), ${term}) > 0 OR instr(d.id, ${q.toLowerCase()}) = 1 THEN 1
                    ELSE 2 END AS score
        FROM documents d JOIN scope s ON s.id = d."workspaceId"
        WHERE (instr(fold_text(d.title), ${term}) > 0 OR instr(d.id, ${q.toLowerCase()}) = 1 OR d."bodyMatch")
          ${boardId ? sql`AND d."boardId" = ${boardId}` : sql``}
          ${kind ? sql`AND d.kind = ${kind}` : sql``}
          ${completion ? sql`AND d.completed = ${completion === "done" ? 1 : 0}` : sql``}
          ${status !== "all" ? sql`AND (d.archived OR s.archived) = ${status === "archived" ? 1 : 0}` : sql``}
      )
      SELECT * FROM hits
      ${id ? sql`WHERE score > ${Number(score)} OR (score = ${Number(score)} AND id > ${id})` : sql``}
      ORDER BY score, id
      LIMIT ${limit + 1}
    `);
    const last = rows.length > limit ? rows[limit - 1] : undefined;
    return {
      items: rows.slice(0, limit).map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        workspaceId: row.workspaceId,
        workspaceTitle: row.workspaceTitle,
        boardId: row.boardId,
        boardTitle: row.boardTitle,
        listId: row.listId,
        workspaceArchived: Boolean(row.workspaceArchived),
        archived: Boolean(row.archived),
        completed: row.completed === null ? null : Boolean(row.completed),
      })),
      nextCursor: last ? `${last.score}.${last.id}` : null,
    };
  }
}
