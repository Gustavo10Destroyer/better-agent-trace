import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type {
  AutomationDefinition,
  CardCover,
  CatalogInput,
  DescriptionDocument,
  EventEnvelope,
  FieldValue,
  GitCoordinationMetadata,
  Reference,
  ReservationResource,
  ReservationMode,
  TraceKind,
  TaskPriority,
  TaskCollaborator,
  TaskDelegation,
  TaskReview,
  ConversationKind,
  MessagePriority,
  TaskState,
} from "@agent-trace/contracts";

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
    isHost: integer({ mode: "boolean" }).notNull().default(false),
    limitedToWorkspaces: integer({ mode: "boolean" }).notNull().default(false),
    identifier: text().notNull().default(""),
    description: text().notNull().default(""),
    integration: text().notNull().default(""),
    ownerId: text(),
    deactivatedAt: text(),
    lastConnectedAt: text(),
  },
  (t) => [
    check("actor_type", sql`${t.type} IN ('human', 'agent', 'system')`),
    uniqueIndex("singleton_host")
      .on(t.isHost)
      .where(sql`${t.isHost} = 1`),
    foreignKey({ columns: [t.ownerId], foreignColumns: [t.id] }),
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

export const workspaceMembers = sqliteTable(
  "workspace_members",
  {
    actorId: text()
      .notNull()
      .references(() => actors.id),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    role: text({ enum: ["viewer", "editor"] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.actorId, t.workspaceId] }),
    index("workspace_members_by_workspace").on(t.workspaceId),
    check("workspace_member_role", sql`${t.role} IN ('viewer', 'editor')`),
  ],
);

export const browserSessions = sqliteTable("browser_sessions", {
  tokenHash: text().primaryKey(),
  credentialId: text().references(() => agentCredentials.id),
  expiresAt: text().notNull(),
});

export const executionHosts = sqliteTable(
  "execution_hosts",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    platform: text({ enum: ["native", "posix", "win32"] }).notNull(),
    createdAt: text().notNull(),
  },
  (t) => [
    check("execution_host_platform", sql`${t.platform} IN ('native', 'posix', 'win32')`),
    uniqueIndex("local_execution_host")
      .on(t.platform)
      .where(sql`${t.platform} = 'native'`),
  ],
);

export const executionHostGrants = sqliteTable(
  "execution_host_grants",
  {
    hostId: text()
      .notNull()
      .references(() => executionHosts.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    grantedAt: text().notNull(),
    revokedAt: text(),
  },
  (t) => [primaryKey({ columns: [t.hostId, t.actorId] }), index("execution_host_grants_actor").on(t.actorId, t.hostId)],
);

export const bindings = sqliteTable(
  "directory_bindings",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    hostId: text()
      .notNull()
      .references(() => executionHosts.id),
    path: text().notNull(),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
    archivedAt: text(),
    revision: integer().notNull().default(1),
  },
  (t) => [
    uniqueIndex("active_binding_host_path")
      .on(t.hostId, t.path)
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
    hostId: text().references(() => executionHosts.id),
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
    index("sessions_host_actor_state").on(t.hostId, t.actorId, t.state),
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
    index("event_entity_sequence").on(t.workspaceId, t.entityId, t.sequence),
    index("event_actor_activity").on(t.actorId, t.occurredAt),
    index("event_history_order").on(t.occurredAt, t.workspaceId, t.sequence),
    uniqueIndex("event_workspace_sequence").on(t.workspaceId, t.sequence),
    foreignKey({
      columns: [t.sessionId, t.workspaceId],
      foreignColumns: [sessions.id, sessions.workspaceId],
    }),
  ],
);

export const privateEvents = sqliteTable(
  "private_workspace_events",
  {
    eventId: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    recipientId: text()
      .notNull()
      .references(() => actors.id),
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
    uniqueIndex("private_workspace_event_sequence").on(t.workspaceId, t.recipientId, t.sequence),
    foreignKey({ columns: [t.sessionId, t.workspaceId], foreignColumns: [sessions.id, sessions.workspaceId] }),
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

export const cardProfiles = sqliteTable("card_profiles", {
  cardId: text()
    .primaryKey()
    .references(() => kanbanItems.id),
  description: text({ mode: "json" }).$type<DescriptionDocument>(),
  startDate: text(),
  dueDate: text(),
  cover: text({ mode: "json" }).$type<CardCover>(),
});

export const cardChecklists = sqliteTable(
  "card_checklists",
  {
    id: text().primaryKey(),
    cardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    title: text().notNull(),
    createdAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [index("card_checklist_order").on(t.cardId, t.createdAt, t.id)],
);

export const checklistItems = sqliteTable(
  "checklist_items",
  {
    id: text().primaryKey(),
    checklistId: text()
      .notNull()
      .references(() => cardChecklists.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    title: text().notNull(),
    rank: integer().notNull(),
    completed: integer({ mode: "boolean" }).notNull().default(false),
    archivedAt: text(),
  },
  (t) => [index("checklist_item_order").on(t.checklistId, t.archivedAt, t.rank, t.id)],
);

export const boardCatalog = sqliteTable(
  "board_catalog",
  {
    id: text().primaryKey(),
    boardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    definition: text({ mode: "json" }).$type<CatalogInput>().notNull(),
    revision: integer().notNull().default(1),
    createdAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [index("board_catalog_order").on(t.boardId, t.createdAt, t.id)],
);

export const cardLabels = sqliteTable(
  "card_labels",
  {
    cardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    labelId: text()
      .notNull()
      .references(() => boardCatalog.id),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.labelId] }), index("label_cards").on(t.labelId)],
);

export const cardFields = sqliteTable(
  "card_fields",
  {
    cardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    fieldId: text()
      .notNull()
      .references(() => boardCatalog.id),
    value: text({ mode: "json" }).$type<FieldValue>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.cardId, t.fieldId] }), index("field_cards").on(t.fieldId)],
);

export const cardComments = sqliteTable(
  "card_comments",
  {
    id: text().primaryKey(),
    cardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    body: text().notNull(),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [index("card_comment_order").on(t.cardId, t.createdAt, t.id)],
);

export const commentMentions = sqliteTable(
  "comment_mentions",
  {
    commentId: text()
      .notNull()
      .references(() => cardComments.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
  },
  (t) => [primaryKey({ columns: [t.commentId, t.actorId] })],
);

export const cardDependencies = sqliteTable(
  "card_dependencies",
  {
    id: text().primaryKey(),
    cardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    targetId: text()
      .notNull()
      .references(() => kanbanItems.id),
    relationship: text({ enum: ["blocks", "relates"] }).notNull(),
    createdAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [
    index("card_dependency_order").on(t.cardId, t.createdAt, t.id),
    index("dependency_target").on(t.targetId),
    uniqueIndex("active_card_dependency")
      .on(t.cardId, t.targetId, t.relationship)
      .where(sql`${t.archivedAt} IS NULL`),
    check("dependency_not_self", sql`${t.cardId} <> ${t.targetId}`),
  ],
);

export const cardAttachments = sqliteTable(
  "card_attachments",
  {
    id: text().primaryKey(),
    cardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    name: text().notNull(),
    mime: text().notNull(),
    size: integer().notNull(),
    hash: text().notNull(),
    sourceAttachmentId: text(),
    preview: text({ enum: ["image", "video"] }),
    createdAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [
    index("card_attachment_order").on(t.cardId, t.createdAt, t.id),
    foreignKey({ columns: [t.sourceAttachmentId], foreignColumns: [t.id] }),
  ],
);

export const artifacts = sqliteTable(
  "artifacts",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    namespace: text().notNull(),
    type: text().notNull(),
    externalId: text().notNull(),
    title: text().notNull(),
    metadataVersion: integer().notNull(),
    metadata: text({ mode: "json" }).$type<Record<string, unknown>>().notNull(),
    createdAt: text().notNull(),
  },
  (t) => [
    uniqueIndex("artifact_external_identity").on(t.workspaceId, t.namespace, t.type, t.externalId, t.metadataVersion),
    uniqueIndex("artifact_workspace_identity").on(t.id, t.workspaceId),
    index("artifacts_workspace_order").on(t.workspaceId, t.id),
  ],
);

export const traceEntries = sqliteTable(
  "trace_entries",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    sessionId: text(),
    createdSequence: integer().notNull(),
    kind: text().$type<TraceKind>().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    references: text({ mode: "json" }).$type<Reference[]>().notNull(),
    revision: integer().notNull(),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [
    uniqueIndex("trace_workspace_sequence").on(t.workspaceId, t.createdSequence),
    index("trace_workspace_archive").on(t.workspaceId, t.archivedAt, t.createdSequence),
    foreignKey({ columns: [t.sessionId, t.workspaceId], foreignColumns: [sessions.id, sessions.workspaceId] }),
  ],
);

export const traceRevisions = sqliteTable(
  "trace_revisions",
  {
    traceId: text()
      .notNull()
      .references(() => traceEntries.id),
    revision: integer().notNull(),
    editorId: text()
      .notNull()
      .references(() => actors.id),
    kind: text().$type<TraceKind>().notNull(),
    title: text().notNull(),
    body: text().notNull(),
    references: text({ mode: "json" }).$type<Reference[]>().notNull(),
    archivedAt: text(),
    recordedAt: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.traceId, t.revision] })],
);

export const checkpoints = sqliteTable(
  "checkpoints",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    sessionId: text(),
    createdSequence: integer().notNull(),
    objective: text().notNull(),
    currentStatus: text().notNull(),
    nextSteps: text().notNull(),
    blockers: text().notNull(),
    references: text({ mode: "json" }).$type<Reference[]>().notNull(),
    createdAt: text().notNull(),
    version: integer().$type<1>().notNull(),
  },
  (t) => [
    uniqueIndex("checkpoint_workspace_sequence").on(t.workspaceId, t.createdSequence),
    index("checkpoints_workspace_session").on(t.workspaceId, t.sessionId, t.createdSequence),
    foreignKey({ columns: [t.sessionId, t.workspaceId], foreignColumns: [sessions.id, sessions.workspaceId] }),
  ],
);

export const cardTasks = sqliteTable(
  "card_tasks",
  {
    cardId: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    cardKind: text().$type<"card">().notNull().default("card"),
    parentCardId: text(),
    published: integer({ mode: "boolean" }).notNull().default(true),
    revision: integer().notNull().default(1),
    state: text().$type<TaskState>().notNull().default("available"),
    priority: text().$type<TaskPriority>().notNull().default("normal"),
    progress: integer().notNull().default(0),
    requirements: text({ mode: "json" }).$type<string[]>().notNull(),
    desiredCapabilities: text({ mode: "json" }).$type<string[]>().notNull().default([]),
    assignedActorId: text().references(() => actors.id),
    blocker: text(),
    checkpointId: text().references(() => checkpoints.id),
    result: text(),
    delegation: text({ mode: "json" }).$type<TaskDelegation>(),
    collaborators: text({ mode: "json" }).$type<TaskCollaborator[]>().notNull().default([]),
    review: text({ mode: "json" }).$type<TaskReview>(),
    evidenceIds: text({ mode: "json" }).$type<string[]>().notNull(),
    updatedAt: text().notNull(),
  },
  (t) => [
    check("card_task_kind", sql`${t.cardKind} = 'card'`),
    check("card_task_parent", sql`${t.parentCardId} IS NULL OR ${t.parentCardId} <> ${t.cardId}`),
    check("card_task_progress", sql`${t.progress} BETWEEN 0 AND 100`),
    foreignKey({
      columns: [t.cardId, t.workspaceId, t.cardKind],
      foreignColumns: [kanbanItems.id, kanbanItems.workspaceId, kanbanItems.kind],
    }),
    foreignKey({
      columns: [t.parentCardId, t.workspaceId, t.cardKind],
      foreignColumns: [kanbanItems.id, kanbanItems.workspaceId, kanbanItems.kind],
    }),
    uniqueIndex("card_task_scope").on(t.cardId, t.workspaceId),
    index("card_task_pool").on(t.workspaceId, t.published, t.cardId),
  ],
);

export const taskLeases = sqliteTable(
  "task_leases",
  {
    id: text().primaryKey(),
    cardId: text().notNull(),
    workspaceId: text().notNull(),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    sessionId: text().notNull(),
    acquiredAt: text().notNull(),
    expiresAt: text().notNull(),
    endedAt: text(),
    endReason: text({
      enum: [
        "expired",
        "session_ended",
        "archived",
        "released",
        "review_requested",
        "completed",
        "cancelled",
        "transferred",
      ],
    }),
  },
  (t) => [
    foreignKey({ columns: [t.cardId, t.workspaceId], foreignColumns: [cardTasks.cardId, cardTasks.workspaceId] }),
    foreignKey({ columns: [t.sessionId, t.workspaceId], foreignColumns: [sessions.id, sessions.workspaceId] }),
    uniqueIndex("task_active_lease")
      .on(t.cardId)
      .where(sql`${t.endedAt} IS NULL`),
    index("task_lease_history").on(t.cardId, t.id),
    index("task_lease_expiry")
      .on(t.expiresAt, t.id)
      .where(sql`${t.endedAt} IS NULL`),
    index("actor_task_leases")
      .on(t.actorId, t.expiresAt)
      .where(sql`${t.endedAt} IS NULL`),
    check("task_lease_end", sql`(${t.endedAt} IS NULL) = (${t.endReason} IS NULL)`),
  ],
);

export const cardArtifacts = sqliteTable(
  "card_artifacts",
  {
    cardId: text().notNull(),
    workspaceId: text().notNull(),
    cardKind: text().$type<"card">().notNull().default("card"),
    artifactId: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cardId, t.artifactId] }),
    check("card_artifact_kind", sql`${t.cardKind} = 'card'`),
    foreignKey({
      columns: [t.cardId, t.workspaceId, t.cardKind],
      foreignColumns: [kanbanItems.id, kanbanItems.workspaceId, kanbanItems.kind],
    }),
    foreignKey({ columns: [t.artifactId, t.workspaceId], foreignColumns: [artifacts.id, artifacts.workspaceId] }),
  ],
);

export const conversations = sqliteTable(
  "conversations",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    kind: text().$type<ConversationKind>().notNull(),
    name: text().notNull(),
    cardId: text(),
    cardKind: text().$type<"card">().notNull().default("card"),
    directKey: text(),
    createdBy: text()
      .notNull()
      .references(() => actors.id),
    createdAt: text().notNull(),
  },
  (t) => [
    uniqueIndex("conversation_scope").on(t.id, t.workspaceId),
    index("conversation_workspace_order").on(t.workspaceId, t.id),
    uniqueIndex("workspace_direct_conversation").on(t.workspaceId, t.directKey),
    uniqueIndex("workspace_card_conversation").on(t.workspaceId, t.cardId),
    uniqueIndex("workspace_broadcast_conversation")
      .on(t.workspaceId)
      .where(sql`${t.kind} = 'broadcast'`),
    check(
      "conversation_scope_kind",
      sql`${t.cardKind} = 'card' AND
    (${t.kind} = 'card') = (${t.cardId} IS NOT NULL) AND
    (${t.kind} = 'direct') = (${t.directKey} IS NOT NULL)`,
    ),
    foreignKey({
      columns: [t.cardId, t.workspaceId, t.cardKind],
      foreignColumns: [kanbanItems.id, kanbanItems.workspaceId, kanbanItems.kind],
    }),
  ],
);

export const conversationMembers = sqliteTable(
  "conversation_members",
  {
    conversationId: text()
      .notNull()
      .references(() => conversations.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    joinedAt: text().notNull(),
    leftAt: text(),
  },
  (t) => [
    primaryKey({ columns: [t.conversationId, t.actorId] }),
    index("actor_conversation_membership").on(t.actorId, t.conversationId),
  ],
);

export const messages = sqliteTable(
  "messages",
  {
    id: text().primaryKey(),
    workspaceId: text().notNull(),
    conversationId: text().notNull(),
    authorId: text()
      .notNull()
      .references(() => actors.id),
    threadId: text(),
    automatedResponseTo: text(),
    automationDepth: integer().notNull().default(0),
    sequence: integer().notNull(),
    persistedAt: text().notNull(),
    priority: text().$type<MessagePriority>().notNull(),
    preview: text().notNull(),
    body: text({ mode: "json" }).$type<DescriptionDocument>().notNull(),
    mentionIds: text({ mode: "json" }).$type<string[]>().notNull(),
    mentionAll: integer({ mode: "boolean" }).notNull(),
    references: text({ mode: "json" }).$type<Reference[]>().notNull(),
  },
  (t) => [
    uniqueIndex("message_conversation_order").on(t.conversationId, t.sequence),
    uniqueIndex("message_conversation_scope").on(t.id, t.conversationId),
    index("message_thread_order").on(t.conversationId, t.threadId, t.sequence),
    index("message_rate_order").on(t.workspaceId, t.authorId, t.persistedAt),
    uniqueIndex("message_automated_response_deduplication")
      .on(t.authorId, t.automatedResponseTo)
      .where(sql`${t.automatedResponseTo} IS NOT NULL`),
    foreignKey({
      columns: [t.conversationId, t.workspaceId],
      foreignColumns: [conversations.id, conversations.workspaceId],
    }),
    foreignKey({ columns: [t.threadId, t.conversationId], foreignColumns: [t.id, t.conversationId] }),
    foreignKey({ columns: [t.automatedResponseTo], foreignColumns: [t.id] }),
  ],
);

export const messageAttachments = sqliteTable(
  "message_attachments",
  {
    id: text().primaryKey(),
    messageId: text()
      .notNull()
      .references(() => messages.id),
    name: text().notNull(),
    mime: text().notNull(),
    size: integer().notNull(),
    hash: text().notNull(),
    preview: text().$type<"image" | "video">(),
    createdAt: text().notNull(),
  },
  (t) => [index("message_attachment_order").on(t.messageId, t.id)],
);

export const messageInbox = sqliteTable(
  "message_inbox",
  {
    messageId: text()
      .notNull()
      .references(() => messages.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    mentioned: integer({ mode: "boolean" }).notNull(),
    adapterReceivedAt: text(),
    contextAvailableAt: text(),
    acknowledgedAt: text(),
    readAt: text(),
  },
  (t) => [primaryKey({ columns: [t.actorId, t.messageId] })],
);

export const templates = sqliteTable(
  "templates",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    kind: text({ enum: ["board", "card"] }).notNull(),
    title: text().notNull(),
    version: integer().$type<1>().notNull(),
    snapshot: text({ mode: "json" }).notNull(),
    revision: integer().notNull().default(1),
    createdAt: text().notNull(),
    archivedAt: text(),
  },
  (t) => [index("templates_workspace_order").on(t.workspaceId, t.archivedAt, t.id)],
);

export const automationRules = sqliteTable(
  "automation_rules",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    boardId: text().notNull(),
    boardKind: text().$type<"board">().notNull().default("board"),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    title: text().notNull(),
    definition: text({ mode: "json" }).$type<AutomationDefinition>().notNull(),
    enabled: integer({ mode: "boolean" }).notNull(),
    afterSequence: integer().notNull(),
    archivedAt: text(),
    revision: integer().notNull().default(1),
    createdAt: text().notNull(),
    updatedAt: text().notNull(),
  },
  (t) => [
    check("automation_board_kind", sql`${t.boardKind} = 'board'`),
    foreignKey({
      columns: [t.boardId, t.workspaceId, t.boardKind],
      foreignColumns: [kanbanItems.id, kanbanItems.workspaceId, kanbanItems.kind],
    }),
    index("automation_board_collection").on(t.boardId, t.archivedAt, t.id),
    index("automation_enabled").on(t.enabled, t.archivedAt, t.id),
  ],
);

export const automationRuns = sqliteTable(
  "automation_runs",
  {
    id: text().primaryKey(),
    ruleId: text()
      .notNull()
      .references(() => automationRules.id),
    cardId: text()
      .notNull()
      .references(() => kanbanItems.id),
    ruleTitle: text().notNull(),
    cardTitle: text().notNull(),
    source: text().notNull(),
    status: text({ enum: ["applied", "skipped", "failed"] }).notNull(),
    reason: text(),
    sequence: integer().notNull(),
    createdAt: text().notNull(),
  },
  (t) => [
    uniqueIndex("automation_run_source").on(t.ruleId, t.cardId, t.source),
    index("automation_run_order").on(t.ruleId, t.sequence),
  ],
);

export const coordinationRepositories = sqliteTable(
  "coordination_repositories",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    key: text().notNull(),
    name: text().notNull(),
    pathCase: text({ enum: ["sensitive", "insensitive"] }).notNull(),
    createdAt: text().notNull(),
  },
  (t) => [uniqueIndex("coordination_repository_key").on(t.workspaceId, t.key)],
);

export const resourceReservations = sqliteTable(
  "resource_reservations",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    sessionId: text(),
    cardId: text(),
    mode: text().$type<ReservationMode>().notNull(),
    resources: text({ mode: "json" }).$type<ReservationResource[]>().notNull(),
    acquiredAt: text().notNull(),
    expiresAt: text().notNull(),
    endedAt: text(),
    endReason: text({ enum: ["released", "administrative", "expired", "session_ended"] }),
    detail: text(),
  },
  (t) => [
    foreignKey({ columns: [t.cardId, t.workspaceId], foreignColumns: [cardTasks.cardId, cardTasks.workspaceId] }),
    foreignKey({ columns: [t.sessionId, t.workspaceId], foreignColumns: [sessions.id, sessions.workspaceId] }),
    index("reservation_workspace_order").on(t.workspaceId, t.id),
    index("reservation_live_expiry")
      .on(t.workspaceId, t.expiresAt)
      .where(sql`${t.endedAt} IS NULL`),
    check("reservation_mode", sql`${t.mode} IN ('shared', 'exclusive', 'advisory')`),
    check("reservation_end", sql`(${t.endedAt} IS NULL) = (${t.endReason} IS NULL)`),
  ],
);

export const reservationAccessRequests = sqliteTable(
  "reservation_access_requests",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    reservationId: text()
      .notNull()
      .references(() => resourceReservations.id),
    holderId: text()
      .notNull()
      .references(() => actors.id),
    requesterId: text()
      .notNull()
      .references(() => actors.id),
    reason: text().notNull(),
    state: text({ enum: ["pending", "approved", "declined"] }).notNull(),
    requestedAt: text().notNull(),
    decidedAt: text(),
    note: text(),
  },
  (t) => [
    index("reservation_access_holder").on(t.workspaceId, t.holderId, t.id),
    index("reservation_access_requester").on(t.workspaceId, t.requesterId, t.id),
    uniqueIndex("reservation_pending_request")
      .on(t.reservationId, t.requesterId)
      .where(sql`${t.state} = 'pending'`),
  ],
);

export const gitCoordinationContexts = sqliteTable(
  "git_coordination_contexts",
  {
    id: text().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => workspaces.id),
    repositoryId: text()
      .notNull()
      .references(() => coordinationRepositories.id),
    sessionId: text().notNull(),
    actorId: text()
      .notNull()
      .references(() => actors.id),
    hostId: text().references(() => executionHosts.id),
    cardId: text(),
    revision: integer().notNull(),
    git: text({ mode: "json" }).$type<GitCoordinationMetadata>().notNull(),
    updatedAt: text().notNull(),
  },
  (t) => [
    foreignKey({ columns: [t.sessionId, t.workspaceId], foreignColumns: [sessions.id, sessions.workspaceId] }),
    foreignKey({ columns: [t.cardId, t.workspaceId], foreignColumns: [cardTasks.cardId, cardTasks.workspaceId] }),
    uniqueIndex("git_context_session_repo").on(t.sessionId, t.repositoryId),
    index("git_context_workspace").on(t.workspaceId, t.id),
    index("git_context_repository").on(t.repositoryId, t.id),
  ],
);
