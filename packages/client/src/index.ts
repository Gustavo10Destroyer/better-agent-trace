import {
  agentHistoryPageSchema,
  actorPageSchema,
  actorSchema,
  agentRegistrationSchema,
  apiErrorSchema,
  artifactPageSchema,
  artifactSchema,
  attachmentSchema,
  attachmentUploadSchema,
  automationPageSchema,
  automationRunPageSchema,
  automationSchema,
  bindingPageSchema,
  browserLogoutSchema,
  bulkCardsResultSchema,
  capabilitiesSchema,
  cardActivityPageSchema,
  cardAttachmentPageSchema,
  cardCommentPageSchema,
  cardCommentSchema,
  cardDependencyPageSchema,
  cardDependencySchema,
  cardDetailsSchema,
  cardFieldSchema,
  cardProjectionSchema,
  cardSchema,
  catalogEntrySchema,
  catalogPageSchema,
  catalogSchema,
  coordinationSyncSchema,
  conversationMemberPageSchema,
  conversationPageSchema,
  conversationSchema,
  coordinationRepositoryPageSchema,
  coordinationRepositorySchema,
  coordinationOverviewSchema,
  coordinationContextSchema,
  coordinationParticipantPageSchema,
  gitContextConflictsSchema,
  gitCoordinationContextPageSchema,
  gitCoordinationContextSchema,
  reservationConflictsSchema,
  reservationAccessPageSchema,
  reservationAccessSchema,
  renewReservationBatchResultSchema,
  resourceReservationPageSchema,
  resourceReservationSchema,
  messageAttachmentPageSchema,
  messageAttachmentUploadSchema,
  messageDetailSchema,
  messageHistoryPageSchema,
  messageInboxItemSchema,
  messageInboxPageSchema,
  checkpointPageSchema,
  checkpointSchema,
  checklistItemSchema,
  checklistItemsPageSchema,
  checklistPageSchema,
  checklistSummarySchema,
  directoryBindingSchema,
  eventEnvelopeSchema,
  executionHostGrantPageSchema,
  executionHostGrantSchema,
  executionHostPageSchema,
  executionHostSchema,
  healthSchema,
  kanbanItemSchema,
  kanbanPageSchema,
  kanbanSnapshotSchema,
  participantCredentialSchema,
  participantPageSchema,
  participantSchema,
  referencePageSchema,
  resolvedWorkspaceSchema,
  searchPageSchema,
  sessionPageSchema,
  sessionOperationalStatusSchema,
  sessionStatusSnapshotSchema,
  sessionSchema,
  templatePageSchema,
  templateSchema,
  tracePageSchema,
  traceRevisionPageSchema,
  traceSchema,
  taskDetailSchema,
  taskLeaseHistoryPageSchema,
  taskPageSchema,
  renewTaskLeasesResultSchema,
  workspaceCursorSchema,
  workspaceHistoryPageSchema,
  workspacePageSchema,
  workspacePresenceSchema,
  workspaceSchema,
} from "@agent-trace/contracts";
import type {
  AcknowledgeMessage,
  ConversationQuery,
  CoordinationRepositoryInput,
  CoordinationParticipantQuery,
  GitContextQuery,
  ReportGitContext,
  DecideReservationAccess,
  ReleaseReservation,
  RequestReservationAccess,
  ReservationAccessQuery,
  ReservationConflictQuery,
  ReservationListQuery,
  ReserveResources,
  CreateConversation,
  HistoryQuery,
  InboxQuery,
  SendMessage,
  AgentHistoryQuery,
  ApiError,
  ArtifactPageQuery,
  AutomationPageQuery,
  AutomationRunQuery,
  BoardAddress,
  BulkCardsInput,
  CardAddress,
  CardCommand,
  ClaimTask,
  CreateTask,
  RenewTaskLeases,
  TaskCommand,
  TaskPageQuery,
  TaskPublication,
  CardProjectionQuery,
  CardResourcesQuery,
  CatalogInput,
  CoordinationSyncQuery,
  CheckpointPageQuery,
  CreateArtifact,
  CreateCheckpoint,
  CreateExecutionHost,
  CreateParticipant,
  CreateTrace,
  CreateTemplate,
  CreateWorkspace,
  EditActor,
  EditAutomation,
  EditParticipant,
  EditTrace,
  EditWorkspace,
  KanbanPageQuery,
  KanbanScope,
  NewAutomation,
  PageQuery,
  Participant,
  ReferencePageQuery,
  RegisterAgent,
  ReportSessionStatus,
  SearchQuery,
  SessionPageQuery,
  TemplatePageQuery,
  TracePageQuery,
  UseTemplate,
  WorkspaceHistoryQuery,
  WorkspacePageQuery,
} from "@agent-trace/contracts";

import { watchWorkspaceEvents } from "./workspace-stream.js";
import type { WatchWorkspaceOptions } from "./workspace-stream.js";

export type { WatchWorkspaceOptions, WorkspaceConnection } from "./workspace-stream.js";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly response?: ApiError,
  ) {
    super(response?.error.message ?? `Request failed with HTTP status ${status}.`);
    this.name = "ApiRequestError";
  }
}

type RequestOptions = {
  method?: "POST" | "PATCH";
  body?: unknown;
  query?: object;
  key?: string | undefined;
  sessionId?: string | undefined;
  signal?: AbortSignal | undefined;
};

export class AgentTraceClient {
  private readonly apiRoot: string;

  constructor(
    baseUrl = "",
    private readonly token?: string,
  ) {
    this.apiRoot = `${baseUrl.replace(/\/$/, "")}/api/v1`;
  }

  private async request<T>(path: string, decoder: { parse: (value: unknown) => T }, options: RequestOptions = {}) {
    const { method = "GET", signal, body, key, query, sessionId } = options;
    const headers = new Headers({ Accept: "application/json" });
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    if (key) headers.set("Idempotency-Key", key);
    if (sessionId) headers.set("Agent-Trace-Session", sessionId);
    const form = body instanceof FormData;
    if (body !== undefined && !form) headers.set("Content-Type", "application/json");

    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined) params.set(name, String(value));
    }

    const response = await fetch(`${this.apiRoot}${path}${params.size ? `?${params}` : ""}`, {
      method,
      headers,
      ...(signal ? { signal } : {}),
      ...(body !== undefined ? { body: form ? body : JSON.stringify(body) } : {}),
    });
    await this.requireSuccess(response);
    return decoder.parse(await response.json());
  }

  private async requireSuccess(response: Response) {
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => undefined);
      const error = apiErrorSchema.safeParse(payload);
      throw new ApiRequestError(response.status, error.success ? error.data : undefined);
    }
    return response;
  }

  health(signal?: AbortSignal) {
    return this.request("/health", healthSchema, { signal });
  }

  me(signal?: AbortSignal) {
    return this.request("/actors/me", actorSchema, { signal });
  }

  capabilities(signal?: AbortSignal) {
    return this.request("/capabilities", capabilitiesSchema, { signal });
  }

  signIn(token: string) {
    return this.request("/auth/host", actorSchema, { method: "POST", body: { token } });
  }

  signOut() {
    return this.request("/auth/logout", browserLogoutSchema, { method: "POST" });
  }

  actors(query: PageQuery = {}, signal?: AbortSignal) {
    return this.request("/actors", actorPageSchema, { query, signal });
  }

  actor(actorId: string, signal?: AbortSignal) {
    return this.request(`/actors/${encodeURIComponent(actorId)}`, actorSchema, { signal });
  }

  registerAgent(input: RegisterAgent) {
    return this.request("/actors", agentRegistrationSchema, { method: "POST", body: input });
  }

  participants(type: Participant["type"], query: PageQuery = {}, signal?: AbortSignal) {
    return this.request("/participants", participantPageSchema, { query: { type, ...query }, signal });
  }

  participant(id: string, signal?: AbortSignal) {
    return this.request(`/participants/${encodeURIComponent(id)}`, participantSchema, { signal });
  }

  createParticipant(input: CreateParticipant) {
    return this.request("/participants", participantSchema, { method: "POST", body: input });
  }

  editParticipant(id: string, input: EditParticipant) {
    return this.request(`/participants/${encodeURIComponent(id)}`, participantSchema, { method: "PATCH", body: input });
  }

  setParticipantActive(id: string, revision: number, active: boolean) {
    return this.request(`/participants/${encodeURIComponent(id)}/status`, participantSchema, {
      method: "POST",
      body: { revision, active },
    });
  }

  issueParticipantCredential(id: string, revision: number) {
    return this.request(`/participants/${encodeURIComponent(id)}/credential`, participantCredentialSchema, {
      method: "POST",
      body: { revision },
    });
  }

  revokeParticipantCredential(id: string, revision: number) {
    return this.request(`/participants/${encodeURIComponent(id)}/credential/revoke`, participantSchema, {
      method: "POST",
      body: { revision },
    });
  }

  rotateAgentCredential() {
    return this.request("/actors/me/credential", agentRegistrationSchema, { method: "POST" });
  }

  editActor(input: EditActor) {
    return this.request("/actors/me", actorSchema, { method: "PATCH", body: input });
  }

  cardDetails(address: CardAddress, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/details`, cardDetailsSchema, { signal });
  }

  card(address: CardAddress, query: CardProjectionQuery = {}, signal?: AbortSignal) {
    return this.request(cardDetailsPath(address), cardProjectionSchema, { query, signal });
  }

  cardChecklists(address: CardAddress, query: CardResourcesQuery = {}, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/checklists`, checklistPageSchema, { query, signal });
  }

  cardChecklist(address: CardAddress, id: string, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/checklists/${encodeURIComponent(id)}`, checklistSummarySchema, {
      signal,
    });
  }

  checklistItems(address: CardAddress, checklistId: string, query: CardResourcesQuery = {}, signal?: AbortSignal) {
    const path = `${cardDetailsPath(address)}/checklists/${encodeURIComponent(checklistId)}/items`;
    return this.request(path, checklistItemsPageSchema, { query, signal });
  }

  checklistItem(address: CardAddress, checklistId: string, itemId: string, signal?: AbortSignal) {
    const path = `${cardDetailsPath(address)}/checklists/${encodeURIComponent(checklistId)}/items/${encodeURIComponent(itemId)}`;
    return this.request(path, checklistItemSchema, { signal });
  }

  cardComments(address: CardAddress, query: CardResourcesQuery = {}, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/comments`, cardCommentPageSchema, { query, signal });
  }

  cardComment(address: CardAddress, id: string, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/comments/${encodeURIComponent(id)}`, cardCommentSchema, {
      signal,
    });
  }

  cardDependencies(address: CardAddress, query: CardResourcesQuery = {}, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/dependencies`, cardDependencyPageSchema, { query, signal });
  }

  cardDependency(address: CardAddress, id: string, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/dependencies/${encodeURIComponent(id)}`, cardDependencySchema, {
      signal,
    });
  }

  cardAttachments(address: CardAddress, query: CardResourcesQuery = {}, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/attachments`, cardAttachmentPageSchema, { query, signal });
  }

  cardAttachment(address: CardAddress, id: string, signal?: AbortSignal) {
    return this.request(
      `${cardDetailsPath(address)}/attachments/${encodeURIComponent(id)}/metadata`,
      attachmentSchema,
      { signal },
    );
  }

  definitions(
    address: BoardAddress | CardAddress,
    kind: "labels" | "fields",
    query: CardResourcesQuery = {},
    signal?: AbortSignal,
  ) {
    const base = "cardId" in address ? cardDetailsPath(address) : boardPath(address);
    return this.request(`${base}/${kind}`, catalogPageSchema, { query, signal });
  }

  definition(
    address: CardAddress,
    kind: "fields",
    id: string,
    signal?: AbortSignal,
  ): Promise<ReturnType<typeof cardFieldSchema.parse>>;
  definition(
    address: BoardAddress | CardAddress,
    kind: "labels" | "fields",
    id: string,
    signal?: AbortSignal,
  ): Promise<ReturnType<typeof catalogEntrySchema.parse>>;
  definition(address: BoardAddress | CardAddress, kind: "labels" | "fields", id: string, signal?: AbortSignal) {
    const base = "cardId" in address ? cardDetailsPath(address) : boardPath(address);
    const path = `${base}/${kind}/${encodeURIComponent(id)}`;
    if ("cardId" in address && kind === "fields") return this.request(path, cardFieldSchema, { signal });
    return this.request(path, catalogEntrySchema, { signal });
  }

  cardActivity(address: CardAddress, before?: number, signal?: AbortSignal) {
    return this.request(`${cardDetailsPath(address)}/activity`, cardActivityPageSchema, { query: { before }, signal });
  }

  duplicateCard(address: CardAddress, revision: number, title: string, key?: string) {
    return this.request(`${cardDetailsPath(address)}/duplicate`, cardSchema, {
      method: "POST",
      body: { revision, title },
      key,
    });
  }

  changeCard(address: CardAddress, revision: number, command: CardCommand, key?: string) {
    return this.request(`${cardDetailsPath(address)}/details`, cardSchema, {
      method: "PATCH",
      body: { revision, command },
      key,
    });
  }

  boardCatalog(address: BoardAddress, signal?: AbortSignal) {
    return this.request(`${boardPath(address)}/catalog`, catalogSchema, { signal });
  }

  createDefinition(address: BoardAddress, definition: CatalogInput, key?: string) {
    return this.request(`${boardPath(address)}/catalog`, catalogEntrySchema, { method: "POST", body: definition, key });
  }

  editDefinition(address: BoardAddress, id: string, revision: number, definition: CatalogInput) {
    return this.request(`${boardPath(address)}/catalog/${encodeURIComponent(id)}`, catalogEntrySchema, {
      method: "PATCH",
      body: { revision, definition },
    });
  }

  archiveDefinition(address: BoardAddress, id: string, revision: number, archived: boolean) {
    return this.request(`${boardPath(address)}/catalog/${encodeURIComponent(id)}/archive`, catalogEntrySchema, {
      method: "POST",
      body: { revision, archived },
    });
  }

  uploadAttachment(address: CardAddress, revision: number, file: File, key?: string) {
    const body = new FormData();
    body.append("file", file);
    return this.request(`${cardDetailsPath(address)}/attachments`, attachmentUploadSchema, {
      method: "POST",
      body,
      query: { revision },
      key,
    });
  }

  attachmentUrl(address: CardAddress, id: string, inline = false) {
    return `${this.apiRoot}${cardDetailsPath(address)}/attachments/${encodeURIComponent(id)}${inline ? "?inline=1" : ""}`;
  }

  async downloadAttachment(address: CardAddress, id: string, options: { range?: string; signal?: AbortSignal } = {}) {
    return this.downloadBlob(this.attachmentUrl(address, id), options);
  }

  private async downloadBlob(url: string, options: { range?: string; signal?: AbortSignal }) {
    const headers = new Headers();
    if (this.token) headers.set("Authorization", `Bearer ${this.token}`);
    if (options.range) headers.set("Range", options.range);
    return this.requireSuccess(
      await fetch(url, {
        headers,
        ...(options.signal ? { signal: options.signal } : {}),
      }),
    );
  }

  kanbanSnapshot(workspaceId: string, boardId?: string, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/kanban`, kanbanSnapshotSchema, { query: { boardId }, signal });
  }

  bulkCards(address: BoardAddress, input: BulkCardsInput, key?: string) {
    return this.request(`${boardPath(address)}/cards/bulk`, bulkCardsResultSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  search(query: SearchQuery, signal?: AbortSignal) {
    return this.request("/search", searchPageSchema, { query, signal });
  }

  automations(address: BoardAddress, query: AutomationPageQuery = {}, signal?: AbortSignal) {
    return this.request(`${boardPath(address)}/automations`, automationPageSchema, { query, signal });
  }

  automation(address: BoardAddress, id: string, signal?: AbortSignal) {
    return this.request(automationPath(address, id), automationSchema, { signal });
  }

  createAutomation(address: BoardAddress, input: NewAutomation, key?: string) {
    return this.request(`${boardPath(address)}/automations`, automationSchema, { method: "POST", body: input, key });
  }

  editAutomation(address: BoardAddress, id: string, input: EditAutomation) {
    return this.request(automationPath(address, id), automationSchema, { method: "PATCH", body: input });
  }

  archiveAutomation(address: BoardAddress, id: string, revision: number, archive: boolean) {
    const path = `${automationPath(address, id)}/${archive ? "archive" : "restore"}`;
    return this.request(path, automationSchema, { method: "POST", body: { revision } });
  }

  automationRuns(address: BoardAddress, query: AutomationRunQuery = {}, signal?: AbortSignal) {
    return this.request(`${boardPath(address)}/automations/runs`, automationRunPageSchema, { query, signal });
  }

  kanbanItems(scope: KanbanScope, query: KanbanPageQuery = {}, signal?: AbortSignal) {
    return this.request(kanbanPath(scope), kanbanPageSchema, { query, signal });
  }

  kanbanItem(scope: KanbanScope, id: string, signal?: AbortSignal) {
    return this.request(kanbanItemPath(scope, id), kanbanItemSchema, { signal });
  }

  createKanbanItem(scope: KanbanScope, title: string, key?: string, sessionId?: string) {
    return this.request(kanbanPath(scope), kanbanItemSchema, { method: "POST", body: { title }, key, sessionId });
  }

  editKanbanItem(scope: KanbanScope, id: string, revision: number, title: string, sessionId?: string) {
    return this.request(kanbanItemPath(scope, id), kanbanItemSchema, {
      method: "PATCH",
      body: { title, revision },
      sessionId,
    });
  }

  archiveKanbanItem(scope: KanbanScope, id: string, revision: number, archive: boolean, sessionId?: string) {
    const path = `${kanbanItemPath(scope, id)}/${archive ? "archive" : "restore"}`;
    return this.request(path, kanbanItemSchema, { method: "POST", body: { revision }, sessionId });
  }

  moveKanbanItem(
    scope: KanbanScope,
    id: string,
    revision: number,
    beforeId: string | null,
    destinationListId?: string,
    sessionId?: string,
  ) {
    const path = `${kanbanItemPath(scope, id)}/${scope.kind === "card" ? "move" : "reorder"}`;
    const body =
      scope.kind === "card"
        ? { revision, beforeId, destinationListId: destinationListId ?? scope.listId }
        : { revision, beforeId };
    return this.request(path, kanbanItemSchema, { method: "POST", body, sessionId });
  }

  completeCard(
    scope: Extract<KanbanScope, { kind: "card" }>,
    id: string,
    revision: number,
    completed: boolean,
    sessionId?: string,
  ) {
    return this.request(`${kanbanItemPath(scope, id)}/complete`, kanbanItemSchema, {
      method: "POST",
      body: { revision, completed },
      sessionId,
    });
  }

  workspaceCursor(workspaceId: string, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/events/cursor`, workspaceCursorSchema, { signal });
  }

  workspaceHistory(workspaceId: string, query: WorkspaceHistoryQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/history`, workspaceHistoryPageSchema, { query, signal });
  }

  workspaceEvent(workspaceId: string, id: string, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/history/${encodeURIComponent(id)}`, eventEnvelopeSchema, {
      signal,
    });
  }

  agentHistory(query: AgentHistoryQuery = {}, signal?: AbortSignal) {
    return this.request("/agent-history", agentHistoryPageSchema, { query, signal });
  }

  traces(workspaceId: string, query: TracePageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/timeline`, tracePageSchema, { query, signal });
  }

  trace(workspaceId: string, id: string, signal?: AbortSignal) {
    return this.request(knowledgePath(workspaceId, "timeline", id), traceSchema, { signal });
  }

  createTrace(workspaceId: string, input: CreateTrace, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/timeline`, traceSchema, { method: "POST", body: input, key });
  }

  editTrace(workspaceId: string, id: string, input: EditTrace) {
    return this.request(knowledgePath(workspaceId, "timeline", id), traceSchema, { method: "PATCH", body: input });
  }

  archiveTrace(workspaceId: string, id: string, revision: number, archived: boolean) {
    return this.request(
      `${knowledgePath(workspaceId, "timeline", id)}/${archived ? "archive" : "restore"}`,
      traceSchema,
      {
        method: "POST",
        body: { revision },
      },
    );
  }

  traceRevisions(workspaceId: string, id: string, before?: number, signal?: AbortSignal) {
    return this.request(`${knowledgePath(workspaceId, "timeline", id)}/revisions`, traceRevisionPageSchema, {
      query: { before },
      signal,
    });
  }

  checkpoints(workspaceId: string, query: CheckpointPageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/checkpoints`, checkpointPageSchema, { query, signal });
  }

  checkpoint(workspaceId: string, id: string, signal?: AbortSignal) {
    return this.request(knowledgePath(workspaceId, "checkpoints", id), checkpointSchema, { signal });
  }

  latestCheckpoint(
    workspaceId: string,
    query: Pick<CheckpointPageQuery, "actorId" | "sessionId"> = {},
    signal?: AbortSignal,
  ) {
    return this.request(`${workspacePath(workspaceId)}/checkpoints/latest`, checkpointSchema.nullable(), {
      query,
      signal,
    });
  }

  createCheckpoint(workspaceId: string, input: CreateCheckpoint, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/checkpoints`, checkpointSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  artifacts(workspaceId: string, query: ArtifactPageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/artifacts`, artifactPageSchema, { query, signal });
  }

  artifact(workspaceId: string, id: string, signal?: AbortSignal) {
    return this.request(knowledgePath(workspaceId, "artifacts", id), artifactSchema, { signal });
  }

  createArtifact(workspaceId: string, input: CreateArtifact, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/artifacts`, artifactSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  references(workspaceId: string, query: ReferencePageQuery, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/references`, referencePageSchema, { query, signal });
  }

  coordinationSync(workspaceId: string, query: CoordinationSyncQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/coordination/sync`, coordinationSyncSchema, { query, signal });
  }

  coordinationOverview(workspaceId: string, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/coordination/overview`, coordinationOverviewSchema, { signal });
  }

  coordinationContext(workspaceId: string, sessionId?: string, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/coordination/context`, coordinationContextSchema, {
      query: { sessionId },
      signal,
    });
  }

  coordinationParticipants(workspaceId: string, query: CoordinationParticipantQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/coordination/participants`, coordinationParticipantPageSchema, {
      query,
      signal,
    });
  }

  workspacePresence(workspaceId: string, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/presence`, workspacePresenceSchema, { signal });
  }

  watchWorkspace(workspaceId: string, options: WatchWorkspaceOptions) {
    return watchWorkspaceEvents(this.apiRoot, workspaceId, options, this.token);
  }

  duplicateCollection(
    address: BoardAddress,
    input: { revision: number; title: string },
    options: { listId?: string; key?: string } = {},
  ) {
    const base = boardPath(address);
    const path = options.listId ? `${base}/lists/${encodeURIComponent(options.listId)}` : base;
    return this.request(`${path}/duplicate`, kanbanItemSchema, { method: "POST", body: input, key: options.key });
  }

  templates(workspaceId: string, query: TemplatePageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/templates`, templatePageSchema, { query, signal });
  }

  template(workspaceId: string, id: string, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/templates/${encodeURIComponent(id)}`, templateSchema, {
      signal,
    });
  }

  saveTemplate(workspaceId: string, input: CreateTemplate, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/templates`, templateSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  applyTemplate(workspaceId: string, id: string, input: UseTemplate, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/templates/${encodeURIComponent(id)}/apply`, kanbanItemSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  archiveTemplate(workspaceId: string, id: string, revision: number, archive: boolean) {
    const path = `${workspacePath(workspaceId)}/templates/${encodeURIComponent(id)}/${archive ? "archive" : "restore"}`;
    return this.request(path, templateSchema, { method: "POST", body: { revision } });
  }

  workspaces(query: WorkspacePageQuery = {}, signal?: AbortSignal) {
    return this.request("/workspaces", workspacePageSchema, { query, signal });
  }

  workspace(workspaceId: string, signal?: AbortSignal) {
    return this.request(workspacePath(workspaceId), workspaceSchema, { signal });
  }

  createWorkspace(input: CreateWorkspace, key?: string) {
    return this.request("/workspaces", workspaceSchema, { method: "POST", body: input, key });
  }

  editWorkspace(workspaceId: string, input: EditWorkspace) {
    return this.request(workspacePath(workspaceId), workspaceSchema, { method: "PATCH", body: input });
  }

  setWorkspaceArchived(workspaceId: string, revision: number, archive: boolean) {
    const path = `${workspacePath(workspaceId)}/${archive ? "archive" : "restore"}`;
    return this.request(path, workspaceSchema, { method: "POST", body: { revision } });
  }

  resolveWorkspace(path: string, hostId?: string, signal?: AbortSignal) {
    return this.request("/workspaces/resolve", resolvedWorkspaceSchema, {
      method: "POST",
      body: { path, hostId },
      signal,
    });
  }

  tasks(workspaceId: string | undefined, query: TaskPageQuery = {}, signal?: AbortSignal) {
    return this.request(workspaceId ? `${workspacePath(workspaceId)}/tasks` : "/tasks", taskPageSchema, {
      query,
      signal,
    });
  }

  task(workspaceId: string, cardId: string, signal?: AbortSignal) {
    return this.request(taskPath(workspaceId, cardId), taskDetailSchema, { signal });
  }

  gitContexts(workspaceId: string, query: GitContextQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/git-contexts`, gitCoordinationContextPageSchema, {
      query,
      signal,
    });
  }

  reportGitContext(workspaceId: string, body: ReportGitContext) {
    return this.request(`${workspacePath(workspaceId)}/git-contexts`, gitCoordinationContextSchema, {
      method: "POST",
      body,
    });
  }

  gitContextConflicts(workspaceId: string, id: string, signal?: AbortSignal) {
    return this.request(
      `${workspacePath(workspaceId)}/git-contexts/${encodeURIComponent(id)}/conflicts`,
      gitContextConflictsSchema,
      { signal },
    );
  }

  coordinationRepositories(workspaceId: string, query: PageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/coordinated-repositories`, coordinationRepositoryPageSchema, {
      query,
      signal,
    });
  }

  registerCoordinationRepository(workspaceId: string, body: CoordinationRepositoryInput) {
    return this.request(`${workspacePath(workspaceId)}/coordinated-repositories`, coordinationRepositorySchema, {
      method: "POST",
      body,
    });
  }

  reservations(workspaceId: string, query: ReservationListQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/reservations`, resourceReservationPageSchema, { query, signal });
  }

  reserveResources(workspaceId: string, body: ReserveResources, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/reservations`, resourceReservationSchema, {
      method: "POST",
      body,
      key,
    });
  }

  resourceConflicts(workspaceId: string, body: ReservationConflictQuery, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/reservations/conflicts`, reservationConflictsSchema, {
      method: "POST",
      body,
      signal,
    });
  }

  renewReservations(workspaceId: string, ids: string[], signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/reservations/renew`, renewReservationBatchResultSchema, {
      method: "POST",
      body: { ids },
      signal,
    });
  }

  renewReservation(workspaceId: string, id: string) {
    return this.request(
      `${workspacePath(workspaceId)}/reservations/${encodeURIComponent(id)}/renew`,
      resourceReservationSchema,
      {
        method: "POST",
      },
    );
  }

  releaseReservation(workspaceId: string, id: string, body: ReleaseReservation) {
    return this.request(
      `${workspacePath(workspaceId)}/reservations/${encodeURIComponent(id)}/release`,
      resourceReservationSchema,
      {
        method: "POST",
        body,
      },
    );
  }

  reservationAccessRequests(workspaceId: string, query: ReservationAccessQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/reservations/access`, reservationAccessPageSchema, {
      query,
      signal,
    });
  }

  requestReservationAccess(workspaceId: string, id: string, body: RequestReservationAccess) {
    return this.request(
      `${workspacePath(workspaceId)}/reservations/${encodeURIComponent(id)}/access`,
      reservationAccessSchema,
      { method: "POST", body },
    );
  }

  decideReservationAccess(workspaceId: string, id: string, body: DecideReservationAccess) {
    return this.request(
      `${workspacePath(workspaceId)}/reservations/access/${encodeURIComponent(id)}/decision`,
      reservationAccessSchema,
      { method: "POST", body },
    );
  }

  conversations(workspaceId: string, query: ConversationQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/conversations`, conversationPageSchema, { query, signal });
  }

  conversation(workspaceId: string, id: string, signal?: AbortSignal) {
    return this.request(conversationPath(workspaceId, id), conversationSchema, { signal });
  }

  createConversation(workspaceId: string, input: CreateConversation, key?: string) {
    return this.request(`${workspacePath(workspaceId)}/conversations`, conversationSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  conversationMembers(workspaceId: string, id: string, query: PageQuery = {}, signal?: AbortSignal) {
    return this.request(`${conversationPath(workspaceId, id)}/members`, conversationMemberPageSchema, {
      query,
      signal,
    });
  }

  setConversationJoined(workspaceId: string, id: string, joined: boolean) {
    return this.request(`${conversationPath(workspaceId, id)}/${joined ? "join" : "leave"}`, conversationSchema, {
      method: "POST",
    });
  }

  messageHistory(workspaceId: string, conversationId: string, query: HistoryQuery = {}, signal?: AbortSignal) {
    return this.request(`${conversationPath(workspaceId, conversationId)}/messages`, messageHistoryPageSchema, {
      query,
      signal,
    });
  }

  message(workspaceId: string, conversationId: string, id: string, signal?: AbortSignal) {
    return this.request(
      `${conversationPath(workspaceId, conversationId)}/messages/${encodeURIComponent(id)}`,
      messageDetailSchema,
      { signal },
    );
  }

  messageAttachments(
    workspaceId: string,
    conversationId: string,
    id: string,
    query: PageQuery = {},
    signal?: AbortSignal,
  ) {
    return this.request(messageAttachmentPath(workspaceId, conversationId, id), messageAttachmentPageSchema, {
      query,
      signal,
    });
  }

  uploadMessageAttachment(workspaceId: string, conversationId: string, id: string, file: File, key?: string) {
    const body = new FormData();
    body.append("file", file);
    return this.request(messageAttachmentPath(workspaceId, conversationId, id), messageAttachmentUploadSchema, {
      method: "POST",
      body,
      key,
    });
  }

  downloadMessageAttachment(
    workspaceId: string,
    conversationId: string,
    id: string,
    attachmentId: string,
    options: { range?: string; signal?: AbortSignal } = {},
  ) {
    return this.downloadBlob(
      `${this.apiRoot}${messageAttachmentPath(workspaceId, conversationId, id)}/${encodeURIComponent(attachmentId)}`,
      options,
    );
  }

  sendMessage(workspaceId: string, conversationId: string, input: SendMessage, key?: string) {
    return this.request(`${conversationPath(workspaceId, conversationId)}/messages`, messageDetailSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  messageInbox(workspaceId: string, query: InboxQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/inbox`, messageInboxPageSchema, { query, signal });
  }

  acknowledgeMessage(workspaceId: string, messageId: string, input: AcknowledgeMessage) {
    return this.request(
      `${workspacePath(workspaceId)}/inbox/${encodeURIComponent(messageId)}/acknowledge`,
      messageInboxItemSchema,
      {
        method: "POST",
        body: input,
      },
    );
  }

  createTask(workspaceId: string, input: CreateTask, key?: string, sessionId?: string) {
    return this.request(`${workspacePath(workspaceId)}/tasks`, taskDetailSchema, {
      method: "POST",
      body: input,
      key,
      sessionId,
    });
  }

  publishTask(workspaceId: string, cardId: string, input: TaskPublication) {
    return this.request(`${taskPath(workspaceId, cardId)}/publication`, taskDetailSchema, {
      method: "POST",
      body: input,
    });
  }

  claimTask(workspaceId: string, cardId: string, input: ClaimTask, key?: string) {
    return this.request(`${taskPath(workspaceId, cardId)}/claim`, taskDetailSchema, {
      method: "POST",
      body: input,
      key,
    });
  }

  renewTaskLeases(workspaceId: string, input: RenewTaskLeases, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/tasks/leases/renew`, renewTaskLeasesResultSchema, {
      method: "POST",
      body: input,
      signal,
    });
  }

  taskCommand(workspaceId: string, cardId: string, input: TaskCommand) {
    return this.request(`${taskPath(workspaceId, cardId)}/command`, taskDetailSchema, { method: "POST", body: input });
  }

  taskLeases(workspaceId: string, cardId: string, query: PageQuery = {}, signal?: AbortSignal) {
    return this.request(`${taskPath(workspaceId, cardId)}/leases`, taskLeaseHistoryPageSchema, { query, signal });
  }

  executionHosts(query: PageQuery = {}, signal?: AbortSignal) {
    return this.request("/execution-hosts", executionHostPageSchema, { query, signal });
  }

  createExecutionHost(input: CreateExecutionHost, key?: string) {
    return this.request("/execution-hosts", executionHostSchema, { method: "POST", body: input, key });
  }

  executionHostGrants(hostId: string, query: PageQuery = {}, signal?: AbortSignal) {
    return this.request(`/execution-hosts/${encodeURIComponent(hostId)}/grants`, executionHostGrantPageSchema, {
      query,
      signal,
    });
  }

  setExecutionHostGrant(hostId: string, actorId: string, active: boolean) {
    return this.request(
      `/execution-hosts/${encodeURIComponent(hostId)}/grants/${encodeURIComponent(actorId)}`,
      executionHostGrantSchema,
      {
        method: "POST",
        body: { active },
      },
    );
  }

  bindings(workspaceId: string, query: PageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/bindings`, bindingPageSchema, { query, signal });
  }

  binding(workspaceId: string, bindingId: string, signal?: AbortSignal) {
    return this.request(bindingPath(workspaceId, bindingId), directoryBindingSchema, { signal });
  }

  createBinding(workspaceId: string, path: string, key?: string, hostId?: string) {
    return this.request(`${workspacePath(workspaceId)}/bindings`, directoryBindingSchema, {
      method: "POST",
      body: { path, hostId },
      key,
    });
  }

  setBindingArchived(workspaceId: string, bindingId: string, revision: number, archive: boolean) {
    const path = `${bindingPath(workspaceId, bindingId)}/${archive ? "archive" : "restore"}`;
    return this.request(path, directoryBindingSchema, { method: "POST", body: { revision } });
  }

  sessions(workspaceId: string, query: SessionPageQuery = {}, signal?: AbortSignal) {
    return this.request(`${workspacePath(workspaceId)}/sessions`, sessionPageSchema, { query, signal });
  }

  session(workspaceId: string, sessionId: string, signal?: AbortSignal) {
    return this.request(sessionPath(workspaceId, sessionId), sessionSchema, { signal });
  }

  startSession(workspaceId: string, key?: string, hostId?: string) {
    return this.request(`${workspacePath(workspaceId)}/sessions`, sessionSchema, {
      method: "POST",
      body: { hostId },
      key,
    });
  }

  sessionOperationalStatus(workspaceId: string, sessionId: string, signal?: AbortSignal) {
    return this.request(`${sessionPath(workspaceId, sessionId)}/operational-status`, sessionStatusSnapshotSchema, {
      signal,
    });
  }

  reportSessionStatus(workspaceId: string, sessionId: string, input: ReportSessionStatus) {
    return this.request(`${sessionPath(workspaceId, sessionId)}/operational-status`, sessionOperationalStatusSchema, {
      method: "POST",
      body: input,
    });
  }

  endSession(workspaceId: string, sessionId: string, revision: number) {
    return this.request(`${sessionPath(workspaceId, sessionId)}/end`, sessionSchema, {
      method: "POST",
      body: { revision },
    });
  }
}

function knowledgePath(workspaceId: string, collection: "timeline" | "checkpoints" | "artifacts", id: string) {
  return `${workspacePath(workspaceId)}/${collection}/${encodeURIComponent(id)}`;
}

function boardPath({ workspaceId, boardId }: BoardAddress) {
  return `${workspacePath(workspaceId)}/boards/${encodeURIComponent(boardId)}`;
}

function automationPath(address: BoardAddress, id: string) {
  return `${boardPath(address)}/automations/${encodeURIComponent(id)}`;
}

function cardDetailsPath(address: CardAddress) {
  return `${boardPath(address)}/cards/${encodeURIComponent(address.cardId)}`;
}

function workspacePath(id: string) {
  return `/workspaces/${encodeURIComponent(id)}`;
}

function kanbanPath(scope: KanbanScope) {
  const boards = `${workspacePath(scope.workspaceId)}/boards`;
  if (scope.kind === "board") return boards;
  const lists = `${boards}/${encodeURIComponent(scope.boardId)}/lists`;
  if (scope.kind === "list") return lists;
  return `${lists}/${encodeURIComponent(scope.listId)}/cards`;
}

function kanbanItemPath(scope: KanbanScope, id: string) {
  return `${kanbanPath(scope)}/${encodeURIComponent(id)}`;
}

function bindingPath(workspaceId: string, bindingId: string) {
  return `${workspacePath(workspaceId)}/bindings/${encodeURIComponent(bindingId)}`;
}

function sessionPath(workspaceId: string, sessionId: string) {
  return `${workspacePath(workspaceId)}/sessions/${encodeURIComponent(sessionId)}`;
}

export function getHealth(baseUrl = "", signal?: AbortSignal) {
  return new AgentTraceClient(baseUrl).health(signal);
}

function taskPath(workspaceId: string, cardId: string) {
  return `${workspacePath(workspaceId)}/tasks/${encodeURIComponent(cardId)}`;
}

function conversationPath(workspaceId: string, conversationId: string) {
  return `${workspacePath(workspaceId)}/conversations/${encodeURIComponent(conversationId)}`;
}

function messageAttachmentPath(workspaceId: string, conversationId: string, messageId: string) {
  return `${conversationPath(workspaceId, conversationId)}/messages/${encodeURIComponent(messageId)}/attachments`;
}
