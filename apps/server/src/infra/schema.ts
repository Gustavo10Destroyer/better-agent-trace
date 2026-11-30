import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { EventEnvelope } from "@agent-trace/contracts";

export const actors = sqliteTable(
  "actors",
  {
    id: text().primaryKey(),
    type: text({ enum: ["human", "agent", "system"] }).notNull(),
    name: text().notNull(),
    avatar: text(),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    check("actor_type", sql`${t.type} IN ('human', 'agent', 'system')`),
    uniqueIndex("singleton_host")
      .on(t.type)
      .where(sql`${t.type} = 'human'`),
  ],
);

export const agentCredentials = sqliteTable(
  "agent_credentials",
  {
    id: text().primaryKey(),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    tokenHash: text().notNull(),
    createdAt: text().notNull(),
    revokedAt: text(),
    revokedBy: text().references(() => actors.id),
  },
  (t) => [
    uniqueIndex("agent_token_hash").on(t.tokenHash),
    uniqueIndex("one_active_agent_token")
      .on(t.actorId)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

export const workspaces = sqliteTable(
  "workspaces",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    description: text().notNull().default(""),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
    archivedAt: text(),
    revision: integer().notNull().default(1),
  },
  (t) => [index("workspaces_status_order").on(t.archivedAt, t.id)],
);

export const bindings = sqliteTable(
  "directory_bindings",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    path: text().notNull(),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
    archivedAt: text(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    uniqueIndex("active_binding_path")
      .on(t.path)
      .where(sql`${t.archivedAt} IS NULL`),
    index("bindings_workspace_order").on(t.workspaceId, t.id),
  ],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    startedAt: text().notNull(),
    endedAt: text(),
    state: text({ enum: ["active", "ended"] })
      .notNull()
      .default("active"),
    revision: integer().notNull().default(1),
  },
  (t) => [
    check(
      "session_state",
      sql`(${t.state} = 'active' AND ${t.endedAt} IS NULL) OR (${t.state} = 'ended' AND ${t.endedAt} IS NOT NULL)`,
    ),
    uniqueIndex("session_identity_scope").on(t.id, t.workspaceId),
    index("sessions_workspace_order").on(t.workspaceId, t.id),
    index("sessions_workspace_state_order").on(t.workspaceId, t.state, t.id),
    index("sessions_actor").on(t.actorId),
  ],
);

export const events = sqliteTable(
  "events",
  {
    eventId: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    sequence: integer().notNull(),
    type: text().notNull(),
    version: integer().notNull(),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    sessionId: text(),
    entityId: text().notNull(),
    occurredAt: text().notNull(),
    payload: text({ mode: "json" }).$type<EventEnvelope["payload"]>().notNull(),
  },
  (t) => [
    uniqueIndex("event_workspace_sequence").on(t.workspaceId, t.sequence),
    foreignKey({
      columns: [t.sessionId, t.workspaceId],
      foreignColumns: [sessions.id, sessions.workspaceId],
    }),
  ],
);

export const creationRequests = sqliteTable(
  "creation_requests",
  {
    actorId: text()
      .notNull()
      .references(() => actors.id),
    key: text().notNull(),
    scope: text().notNull(),
    fingerprint: text().notNull(),
    body: text({ mode: "json" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.scope, t.key] })],
);

export const kanbanItems = sqliteTable(
  "kanban_items",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    kind: text({ enum: ["board", "list", "card"] }).notNull(),
    parentId: text(),
    parentKind: text({ enum: ["board", "list"] }),
    title: text().notNull(),
    rank: integer().notNull(),
    completed: integer({ mode: "boolean" }).notNull().default(false),
    revision: integer().notNull().default(1),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [
    check(
      "kanban_parent_kind",
      sql`
      (${t.kind} = 'board' AND ${t.parentId} IS NULL AND ${t.parentKind} IS NULL)
      OR (${t.kind} = 'list' AND ${t.parentId} IS NOT NULL AND ${t.parentKind} IS 'board')
      OR (${t.kind} = 'card' AND ${t.parentId} IS NOT NULL AND ${t.parentKind} IS 'list')
    `,
    ),
    check("kanban_completion", sql`${t.completed} = 0 OR (${t.kind} = 'card' AND ${t.completed} = 1)`),
    check("kanban_positive_rank", sql`${t.rank} > 0`),
    uniqueIndex("kanban_parent_identity").on(t.id, t.workspaceId, t.kind),
    index("kanban_collection_order").on(t.workspaceId, t.kind, t.parentId, t.archivedAt, t.rank, t.id),
    foreignKey({
      columns: [t.parentId, t.workspaceId, t.parentKind],
      foreignColumns: [t.id, t.workspaceId, t.kind],
    }),
  ],
);
