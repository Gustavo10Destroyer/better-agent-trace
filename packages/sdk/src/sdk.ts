import { AgentTraceClient } from "@agent-trace/client";
import type {
  Actor,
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
  CreateTemplate,
  CreateTrace,
  CreateWorkspace,
  EditActor,
  EditAutomation,
  EditTrace,
  EditWorkspace,
  KanbanPageQuery,
  KanbanScope,
  NewAutomation,
  PageQuery,
  Permission,
  ReferencePageQuery,
  RegisterAgent,
  ReportSessionStatus,
  SearchQuery,
  SearchResult,
  SessionPageQuery,
  TemplatePageQuery,
  TraceKind,
  TracePageQuery,
  UseTemplate,
  WorkspaceHistoryQuery,
  WorkspacePageQuery,
} from "@agent-trace/contracts";
import type { Capabilities } from "@agent-trace/contracts";

import { PermissionDeniedError } from "./errors.js";
import { paginate } from "./pagination.js";
import { TaskLeaseMaintenance } from "./task-leases.js";
import type { TaskLeaseMaintenanceOptions } from "./task-leases.js";
import { ResourceLeaseMaintenance } from "./resource-leases.js";
import type { ResourceLeaseMaintenanceOptions } from "./resource-leases.js";
import { watchWorkspace } from "./watch.js";
import type { WatchOptions, WorkspaceWatchEvent } from "./watch.js";

export interface AgentTraceOptions {
  /** Loopback API origin. Defaults to http://127.0.0.1:4310. */
  baseUrl?: string;
  /** Host token (at_host_...) or an agent token (at_agent_...). */
  token?: string;
}

export interface RequestOptions {
  signal?: AbortSignal | undefined;
  /** Idempotency key for repeatable create operations. */
  key?: string | undefined;
  /** Session header for session-aware card operations. */
  sessionId?: string | undefined;
}

export type HostRequestOptions = RequestOptions & { hostId?: string | undefined };

type MutableSession = { sessionId?: string | undefined };

export type CardLocation = CardAddress & { listId: string };

function withSession<T extends MutableSession>(input: T, sessionId: string | undefined): T {
  if (!sessionId || input.sessionId) return input;
  return { ...input, sessionId };
}

function compact<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  return Object.fromEntries(entries) as { [K in keyof T]?: Exclude<T[K], undefined> };
}

function cursorQuery<Cursor>(cursor: Cursor | undefined, name = "cursor") {
  return cursor === undefined ? {} : { [name]: cursor };
}

export class ActorsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(query: PageQuery = {}, options: RequestOptions = {}) {
    return this.client.actors(query, options.signal);
  }

  iterate(query: PageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list({ ...query, ...cursorQuery(cursor) }, options));
  }

  get(actorId: string, options: RequestOptions = {}) {
    return this.client.actor(actorId, options.signal);
  }

  me(options: RequestOptions = {}) {
    return this.client.me(options.signal);
  }

  capabilities(options: RequestOptions = {}) {
    return this.client.capabilities(options.signal);
  }

  register(input: RegisterAgent, options: RequestOptions = {}) {
    void options;
    return this.client.registerAgent(input);
  }

  rotateCredential() {
    return this.client.rotateAgentCredential();
  }

  edit(input: EditActor) {
    return this.client.editActor(input);
  }
}

export class WorkspacesApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(query: WorkspacePageQuery = {}, options: RequestOptions = {}) {
    return this.client.workspaces(query, options.signal);
  }

  iterate(query: WorkspacePageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list({ ...query, ...cursorQuery(cursor) }, options));
  }

  get(workspaceId: string, options: RequestOptions = {}) {
    return this.client.workspace(workspaceId, options.signal);
  }

  create(input: CreateWorkspace, options: RequestOptions = {}) {
    return this.client.createWorkspace(input, options.key);
  }

  edit(workspaceId: string, input: EditWorkspace, options: RequestOptions = {}) {
    void options;
    return this.client.editWorkspace(workspaceId, input);
  }

  archive(workspaceId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.setWorkspaceArchived(workspaceId, revision, true);
  }

  restore(workspaceId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.setWorkspaceArchived(workspaceId, revision, false);
  }

  presence(workspaceId: string, options: RequestOptions = {}) {
    return this.client.workspacePresence(workspaceId, options.signal);
  }

  resolve(path: string, options: HostRequestOptions = {}) {
    return this.client.resolveWorkspace(path, options.hostId, options.signal);
  }
}

export class CoordinationApi {
  constructor(private readonly client: AgentTraceClient) {}

  sync(workspaceId: string, query: CoordinationSyncQuery = {}, options: RequestOptions = {}) {
    return this.client.coordinationSync(workspaceId, query, options.signal);
  }

  overview(workspaceId: string, options: RequestOptions = {}) {
    return this.client.coordinationOverview(workspaceId, options.signal);
  }

  getContext(workspaceId: string, options: RequestOptions = {}) {
    return this.client.coordinationContext(workspaceId, options.sessionId, options.signal);
  }

  participants(workspaceId: string, query: CoordinationParticipantQuery = {}, options: RequestOptions = {}) {
    return this.client.coordinationParticipants(workspaceId, query, options.signal);
  }
}

export class ExecutionHostsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(query: PageQuery = {}, options: RequestOptions = {}) {
    return this.client.executionHosts(query, options.signal);
  }

  create(input: CreateExecutionHost, options: RequestOptions = {}) {
    return this.client.createExecutionHost(input, options.key);
  }

  grants(hostId: string, query: PageQuery = {}, options: RequestOptions = {}) {
    return this.client.executionHostGrants(hostId, query, options.signal);
  }

  setGrant(hostId: string, actorId: string, active: boolean) {
    return this.client.setExecutionHostGrant(hostId, actorId, active);
  }
}

export class BindingsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: PageQuery = {}, options: RequestOptions = {}) {
    return this.client.bindings(workspaceId, query, options.signal);
  }

  iterate(workspaceId: string, query: PageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(workspaceId, { ...query, ...cursorQuery(cursor) }, options));
  }

  get(workspaceId: string, bindingId: string, options: RequestOptions = {}) {
    return this.client.binding(workspaceId, bindingId, options.signal);
  }

  create(workspaceId: string, path: string, options: HostRequestOptions = {}) {
    return this.client.createBinding(workspaceId, path, options.key, options.hostId);
  }

  archive(workspaceId: string, bindingId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.setBindingArchived(workspaceId, bindingId, revision, true);
  }

  restore(workspaceId: string, bindingId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.setBindingArchived(workspaceId, bindingId, revision, false);
  }
}

export class ChannelsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: ConversationQuery = {}, options: RequestOptions = {}) {
    return this.client.conversations(workspaceId, query, options.signal);
  }

  get(workspaceId: string, id: string, options: RequestOptions = {}) {
    return this.client.conversation(workspaceId, id, options.signal);
  }

  create(workspaceId: string, input: CreateConversation, options: RequestOptions = {}) {
    return this.client.createConversation(workspaceId, input, options.key);
  }

  members(workspaceId: string, id: string, query: PageQuery = {}, options: RequestOptions = {}) {
    return this.client.conversationMembers(workspaceId, id, query, options.signal);
  }

  join(workspaceId: string, id: string) {
    return this.client.setConversationJoined(workspaceId, id, true);
  }

  leave(workspaceId: string, id: string) {
    return this.client.setConversationJoined(workspaceId, id, false);
  }
}

export class MessagesApi {
  constructor(private readonly client: AgentTraceClient) {}

  history(workspaceId: string, conversationId: string, query: HistoryQuery = {}, options: RequestOptions = {}) {
    return this.client.messageHistory(workspaceId, conversationId, query, options.signal);
  }

  get(workspaceId: string, conversationId: string, id: string, options: RequestOptions = {}) {
    return this.client.message(workspaceId, conversationId, id, options.signal);
  }

  attachments(
    workspaceId: string,
    conversationId: string,
    id: string,
    query: PageQuery = {},
    options: RequestOptions = {},
  ) {
    return this.client.messageAttachments(workspaceId, conversationId, id, query, options.signal);
  }

  attach(workspaceId: string, conversationId: string, id: string, file: File, options: RequestOptions = {}) {
    return this.client.uploadMessageAttachment(workspaceId, conversationId, id, file, options.key);
  }

  downloadAttachment(
    workspaceId: string,
    conversationId: string,
    id: string,
    attachmentId: string,
    options: { range?: string; signal?: AbortSignal } = {},
  ) {
    return this.client.downloadMessageAttachment(workspaceId, conversationId, id, attachmentId, options);
  }

  send(workspaceId: string, conversationId: string, input: SendMessage, options: RequestOptions = {}) {
    return this.client.sendMessage(workspaceId, conversationId, input, options.key);
  }

  reply(
    workspaceId: string,
    conversationId: string,
    threadId: string,
    input: Omit<SendMessage, "threadId">,
    options: RequestOptions = {},
  ) {
    return this.send(workspaceId, conversationId, { ...input, threadId }, options);
  }

  inbox(workspaceId: string, query: InboxQuery = {}, options: RequestOptions = {}) {
    return this.client.messageInbox(workspaceId, query, options.signal);
  }

  acknowledge(workspaceId: string, messageId: string, input: AcknowledgeMessage = { stage: "acknowledged" }) {
    return this.client.acknowledgeMessage(workspaceId, messageId, input);
  }
}

export class ResourcesApi {
  constructor(private readonly client: AgentTraceClient) {}

  repositories(workspaceId: string, query: PageQuery = {}, options: RequestOptions = {}) {
    return this.client.coordinationRepositories(workspaceId, query, options.signal);
  }

  registerRepository(workspaceId: string, input: CoordinationRepositoryInput) {
    return this.client.registerCoordinationRepository(workspaceId, input);
  }

  gitContexts(workspaceId: string, query: GitContextQuery = {}, options: RequestOptions = {}) {
    return this.client.gitContexts(workspaceId, query, options.signal);
  }

  reportGitContext(workspaceId: string, input: ReportGitContext) {
    return this.client.reportGitContext(workspaceId, input);
  }

  gitConflicts(workspaceId: string, contextId: string, options: RequestOptions = {}) {
    return this.client.gitContextConflicts(workspaceId, contextId, options.signal);
  }

  list(workspaceId: string, query: ReservationListQuery = {}, options: RequestOptions = {}) {
    return this.client.reservations(workspaceId, query, options.signal);
  }

  conflicts(workspaceId: string, input: ReservationConflictQuery, options: RequestOptions = {}) {
    return this.client.resourceConflicts(workspaceId, input, options.signal);
  }

  reserve(workspaceId: string, input: ReserveResources, options: RequestOptions = {}) {
    return this.client.reserveResources(workspaceId, input, options.key);
  }

  renew(workspaceId: string, id: string) {
    return this.client.renewReservation(workspaceId, id);
  }

  maintain(options: ResourceLeaseMaintenanceOptions = {}) {
    return new ResourceLeaseMaintenance(this.client, options);
  }

  release(workspaceId: string, id: string, input: ReleaseReservation = {}) {
    return this.client.releaseReservation(workspaceId, id, input);
  }

  accessRequests(workspaceId: string, query: ReservationAccessQuery = {}, options: RequestOptions = {}) {
    return this.client.reservationAccessRequests(workspaceId, query, options.signal);
  }

  requestAccess(workspaceId: string, reservationId: string, input: RequestReservationAccess) {
    return this.client.requestReservationAccess(workspaceId, reservationId, input);
  }

  decideAccess(workspaceId: string, requestId: string, input: DecideReservationAccess) {
    return this.client.decideReservationAccess(workspaceId, requestId, input);
  }
}

export class TasksApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId?: string, query: TaskPageQuery = {}, options: RequestOptions = {}) {
    return this.client.tasks(workspaceId, query, options.signal);
  }

  available(workspaceId?: string, query: Omit<TaskPageQuery, "available"> = {}, options: RequestOptions = {}) {
    return this.list(workspaceId, { ...query, available: true }, options);
  }

  get(workspaceId: string, cardId: string, options: RequestOptions = {}) {
    return this.client.task(workspaceId, cardId, options.signal);
  }

  create(workspaceId: string, input: CreateTask, options: RequestOptions = {}) {
    return this.client.createTask(workspaceId, input, options.key, options.sessionId);
  }

  publish(workspaceId: string, cardId: string, input: TaskPublication) {
    return this.client.publishTask(workspaceId, cardId, input);
  }

  claim(workspaceId: string, cardId: string, input: ClaimTask, options: RequestOptions = {}) {
    return this.client.claimTask(workspaceId, cardId, input, options.key);
  }

  renew(workspaceId: string, input: RenewTaskLeases, options: RequestOptions = {}) {
    return this.client.renewTaskLeases(workspaceId, input, options.signal);
  }

  maintain(options: TaskLeaseMaintenanceOptions = {}) {
    return new TaskLeaseMaintenance(this.client, options);
  }

  command(workspaceId: string, cardId: string, input: TaskCommand) {
    return this.client.taskCommand(workspaceId, cardId, input);
  }

  leases(workspaceId: string, cardId: string, query: PageQuery = {}, options: RequestOptions = {}) {
    return this.client.taskLeases(workspaceId, cardId, query, options.signal);
  }
}

export class SessionsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: SessionPageQuery = {}, options: RequestOptions = {}) {
    return this.client.sessions(workspaceId, query, options.signal);
  }

  iterate(workspaceId: string, query: SessionPageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(workspaceId, { ...query, ...cursorQuery(cursor) }, options));
  }

  get(workspaceId: string, sessionId: string, options: RequestOptions = {}) {
    return this.client.session(workspaceId, sessionId, options.signal);
  }

  start(workspaceId: string, options: HostRequestOptions = {}) {
    return this.client.startSession(workspaceId, options.key, options.hostId);
  }

  operationalStatus(workspaceId: string, sessionId: string, options: RequestOptions = {}) {
    return this.client.sessionOperationalStatus(workspaceId, sessionId, options.signal);
  }

  reportStatus(workspaceId: string, sessionId: string, input: ReportSessionStatus) {
    return this.client.reportSessionStatus(workspaceId, sessionId, input);
  }

  end(workspaceId: string, sessionId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.endSession(workspaceId, sessionId, revision);
  }
}

export class KanbanApi {
  constructor(private readonly client: AgentTraceClient) {}

  snapshot(workspaceId: string, boardId?: string, options: RequestOptions = {}) {
    return this.client.kanbanSnapshot(workspaceId, boardId, options.signal);
  }

  list(scope: KanbanScope, query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.client.kanbanItems(scope, query, options.signal);
  }

  iterate(scope: KanbanScope, query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(scope, { ...query, ...cursorQuery(cursor) }, options));
  }

  get(scope: KanbanScope, id: string, options: RequestOptions = {}) {
    return this.client.kanbanItem(scope, id, options.signal);
  }

  create(scope: KanbanScope, title: string, options: RequestOptions = {}) {
    return this.client.createKanbanItem(scope, title, options.key, options.sessionId);
  }

  edit(scope: KanbanScope, id: string, revision: number, title: string, options: RequestOptions = {}) {
    return this.client.editKanbanItem(scope, id, revision, title, options.sessionId);
  }

  archive(scope: KanbanScope, id: string, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem(scope, id, revision, true, options.sessionId);
  }

  restore(scope: KanbanScope, id: string, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem(scope, id, revision, false, options.sessionId);
  }

  move(
    scope: KanbanScope,
    id: string,
    revision: number,
    beforeId: string | null,
    destinationListId?: string,
    options: RequestOptions = {},
  ) {
    return this.client.moveKanbanItem(scope, id, revision, beforeId, destinationListId, options.sessionId);
  }

  complete(
    scope: Extract<KanbanScope, { kind: "card" }>,
    id: string,
    revision: number,
    completed: boolean,
    options: RequestOptions = {},
  ) {
    return this.client.completeCard(scope, id, revision, completed, options.sessionId);
  }
}

export class BoardsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.client.kanbanItems({ kind: "board", workspaceId }, query, options.signal);
  }

  iterate(workspaceId: string, query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(workspaceId, { ...query, ...cursorQuery(cursor) }, options));
  }

  create(workspaceId: string, title: string, options: RequestOptions = {}) {
    return this.client.createKanbanItem({ kind: "board", workspaceId }, title, options.key, options.sessionId);
  }

  get(workspaceId: string, boardId: string, options: RequestOptions = {}) {
    return this.client.kanbanItem({ kind: "board", workspaceId }, boardId, options.signal);
  }

  edit(workspaceId: string, boardId: string, revision: number, title: string, options: RequestOptions = {}) {
    return this.client.editKanbanItem({ kind: "board", workspaceId }, boardId, revision, title, options.sessionId);
  }

  archive(workspaceId: string, boardId: string, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem({ kind: "board", workspaceId }, boardId, revision, true, options.sessionId);
  }

  restore(workspaceId: string, boardId: string, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem({ kind: "board", workspaceId }, boardId, revision, false, options.sessionId);
  }

  duplicate(workspaceId: string, boardId: string, title: string, revision: number, options: RequestOptions = {}) {
    return this.client.duplicateCollection(
      { workspaceId, boardId },
      { title, revision },
      compact({ key: options.key }),
    );
  }

  snapshot(workspaceId: string, boardId?: string, options: RequestOptions = {}) {
    return this.client.kanbanSnapshot(workspaceId, boardId, options.signal);
  }
}

export class ListsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, boardId: string, query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.client.kanbanItems({ kind: "list", workspaceId, boardId }, query, options.signal);
  }

  iterate(workspaceId: string, boardId: string, query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(workspaceId, boardId, { ...query, ...cursorQuery(cursor) }, options));
  }

  create(workspaceId: string, boardId: string, title: string, options: RequestOptions = {}) {
    return this.client.createKanbanItem({ kind: "list", workspaceId, boardId }, title, options.key, options.sessionId);
  }

  get(workspaceId: string, boardId: string, listId: string, options: RequestOptions = {}) {
    return this.client.kanbanItem({ kind: "list", workspaceId, boardId }, listId, options.signal);
  }

  edit(
    workspaceId: string,
    boardId: string,
    listId: string,
    revision: number,
    title: string,
    options: RequestOptions = {},
  ) {
    return this.client.editKanbanItem(
      { kind: "list", workspaceId, boardId },
      listId,
      revision,
      title,
      options.sessionId,
    );
  }

  archive(workspaceId: string, boardId: string, listId: string, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem(
      { kind: "list", workspaceId, boardId },
      listId,
      revision,
      true,
      options.sessionId,
    );
  }

  restore(workspaceId: string, boardId: string, listId: string, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem(
      { kind: "list", workspaceId, boardId },
      listId,
      revision,
      false,
      options.sessionId,
    );
  }

  move(
    workspaceId: string,
    boardId: string,
    listId: string,
    revision: number,
    beforeId: string | null,
    options: RequestOptions = {},
  ) {
    return this.client.moveKanbanItem(
      { kind: "list", workspaceId, boardId },
      listId,
      revision,
      beforeId,
      undefined,
      options.sessionId,
    );
  }

  duplicate(
    workspaceId: string,
    boardId: string,
    listId: string,
    title: string,
    revision: number,
    options: RequestOptions = {},
  ) {
    return this.client.duplicateCollection(
      { workspaceId, boardId },
      { title, revision },
      compact({ listId, key: options.key }),
    );
  }
}

export class CardsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(
    workspaceId: string,
    boardId: string,
    listId: string,
    query: KanbanPageQuery = {},
    options: RequestOptions = {},
  ) {
    return this.client.kanbanItems({ kind: "card", workspaceId, boardId, listId }, query, options.signal);
  }

  iterate(
    workspaceId: string,
    boardId: string,
    listId: string,
    query: KanbanPageQuery = {},
    options: RequestOptions = {},
  ) {
    return paginate((cursor) => this.list(workspaceId, boardId, listId, { ...query, ...cursorQuery(cursor) }, options));
  }

  create(workspaceId: string, boardId: string, listId: string, title: string, options: RequestOptions = {}) {
    return this.client.createKanbanItem(
      { kind: "card", workspaceId, boardId, listId },
      title,
      options.key,
      options.sessionId,
    );
  }

  get(address: CardLocation, options: RequestOptions = {}) {
    return this.client.kanbanItem({ kind: "card", ...address }, address.cardId, options.signal);
  }

  edit(address: CardLocation, revision: number, title: string, options: RequestOptions = {}) {
    return this.client.editKanbanItem({ kind: "card", ...address }, address.cardId, revision, title, options.sessionId);
  }

  archive(address: CardLocation, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem(
      { kind: "card", ...address },
      address.cardId,
      revision,
      true,
      options.sessionId,
    );
  }

  restore(address: CardLocation, revision: number, options: RequestOptions = {}) {
    return this.client.archiveKanbanItem(
      { kind: "card", ...address },
      address.cardId,
      revision,
      false,
      options.sessionId,
    );
  }

  move(
    address: CardLocation,
    revision: number,
    beforeId: string | null,
    destinationListId?: string,
    options: RequestOptions = {},
  ) {
    return this.client.moveKanbanItem(
      { kind: "card", ...address },
      address.cardId,
      revision,
      beforeId,
      destinationListId,
      options.sessionId,
    );
  }

  complete(address: CardLocation, revision: number, completed: boolean, options: RequestOptions = {}) {
    return this.client.completeCard(
      { kind: "card", ...address },
      address.cardId,
      revision,
      completed,
      options.sessionId,
    );
  }

  duplicate(address: CardAddress, revision: number, title: string, options: RequestOptions = {}) {
    return this.client.duplicateCard(address, revision, title, options.key);
  }

  details(address: CardAddress, options: RequestOptions = {}) {
    return this.client.cardDetails(address, options.signal);
  }

  projection(address: CardAddress, query: CardProjectionQuery = {}, options: RequestOptions = {}) {
    return this.client.card(address, query, options.signal);
  }

  command(address: CardAddress, revision: number, command: CardCommand, options: RequestOptions = {}) {
    return this.client.changeCard(address, revision, command, options.key);
  }

  activity(address: CardAddress, before?: number, options: RequestOptions = {}) {
    return this.client.cardActivity(address, before, options.signal);
  }

  checklists(address: CardAddress, query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.client.cardChecklists(address, query, options.signal);
  }

  checklist(address: CardAddress, checklistId: string, options: RequestOptions = {}) {
    return this.client.cardChecklist(address, checklistId, options.signal);
  }

  checklistItems(
    address: CardAddress,
    checklistId: string,
    query: CardResourcesQuery = {},
    options: RequestOptions = {},
  ) {
    return this.client.checklistItems(address, checklistId, query, options.signal);
  }

  checklistItem(address: CardAddress, checklistId: string, itemId: string, options: RequestOptions = {}) {
    return this.client.checklistItem(address, checklistId, itemId, options.signal);
  }

  comments(address: CardAddress, query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.client.cardComments(address, query, options.signal);
  }

  comment(address: CardAddress, commentId: string, options: RequestOptions = {}) {
    return this.client.cardComment(address, commentId, options.signal);
  }

  dependencies(address: CardAddress, query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.client.cardDependencies(address, query, options.signal);
  }

  dependency(address: CardAddress, dependencyId: string, options: RequestOptions = {}) {
    return this.client.cardDependency(address, dependencyId, options.signal);
  }

  attachments(address: CardAddress, query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.client.cardAttachments(address, query, options.signal);
  }

  attachment(address: CardAddress, attachmentId: string, options: RequestOptions = {}) {
    return this.client.cardAttachment(address, attachmentId, options.signal);
  }

  definitions(
    address: BoardAddress | CardAddress,
    kind: "labels" | "fields",
    query: CardResourcesQuery = {},
    options: RequestOptions = {},
  ) {
    return this.client.definitions(address, kind, query, options.signal);
  }

  label(address: BoardAddress | CardAddress, labelId: string, options: RequestOptions = {}) {
    return this.client.definition(address, "labels", labelId, options.signal);
  }

  field(address: CardAddress, fieldId: string, options: RequestOptions = {}) {
    return this.client.definition(address, "fields", fieldId, options.signal);
  }

  uploadAttachment(address: CardAddress, revision: number, file: File, options: RequestOptions = {}) {
    return this.client.uploadAttachment(address, revision, file, options.key);
  }

  downloadAttachment(address: CardAddress, attachmentId: string, options: RequestOptions & { range?: string } = {}) {
    return this.client.downloadAttachment(
      address,
      attachmentId,
      compact({
        range: options.range,
        signal: options.signal,
      }),
    );
  }

  attachmentUrl(address: CardAddress, attachmentId: string, inline = false) {
    return this.client.attachmentUrl(address, attachmentId, inline);
  }

  setDescription(
    address: CardAddress,
    revision: number,
    value: Extract<CardCommand, { type: "description.set" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "description.set", value }, options);
  }

  replaceDescriptionBlock(
    address: CardAddress,
    revision: number,
    index: number,
    value: Extract<CardCommand, { type: "description.block.replace" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "description.block.replace", index, value }, options);
  }

  setDates(
    address: CardAddress,
    revision: number,
    startDate: string | null,
    dueDate: string | null,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "dates.set", startDate, dueDate }, options);
  }

  setCover(
    address: CardAddress,
    revision: number,
    value: Extract<CardCommand, { type: "cover.set" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "cover.set", value }, options);
  }

  setLabel(address: CardAddress, revision: number, labelId: string, selected: boolean, options: RequestOptions = {}) {
    return this.command(address, revision, { type: "label.set", labelId, selected }, options);
  }

  setField(
    address: CardAddress,
    revision: number,
    fieldId: string,
    value: Extract<CardCommand, { type: "field.set" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "field.set", fieldId, value }, options);
  }

  createChecklist(address: CardAddress, revision: number, title: string, options: RequestOptions = {}) {
    return this.command(address, revision, { type: "checklist.create", title }, options);
  }

  editChecklist(
    address: CardAddress,
    revision: number,
    checklistId: string,
    title: string,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "checklist.edit", checklistId, title }, options);
  }

  archiveChecklist(
    address: CardAddress,
    revision: number,
    checklistId: string,
    archived: boolean,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "checklist.archive", checklistId, archived }, options);
  }

  createChecklistItem(
    address: CardAddress,
    revision: number,
    checklistId: string,
    title: string,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "checklistItem.create", checklistId, title }, options);
  }

  editChecklistItem(
    address: CardAddress,
    revision: number,
    checklistId: string,
    itemId: string,
    title: string,
    completed: boolean,
    options: RequestOptions = {},
  ) {
    return this.command(
      address,
      revision,
      { type: "checklistItem.edit", checklistId, itemId, title, completed },
      options,
    );
  }

  archiveChecklistItem(
    address: CardAddress,
    revision: number,
    checklistId: string,
    itemId: string,
    archived: boolean,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "checklistItem.archive", checklistId, itemId, archived }, options);
  }

  moveChecklistItem(
    address: CardAddress,
    revision: number,
    checklistId: string,
    itemId: string,
    beforeId: string | null,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "checklistItem.move", checklistId, itemId, beforeId }, options);
  }

  createComment(
    address: CardAddress,
    revision: number,
    body: string,
    mentionIds: string[] = [],
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "comment.create", body, mentionIds }, options);
  }

  editComment(
    address: CardAddress,
    revision: number,
    commentId: string,
    body: string,
    mentionIds: string[] = [],
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "comment.edit", commentId, body, mentionIds }, options);
  }

  archiveComment(
    address: CardAddress,
    revision: number,
    commentId: string,
    archived: boolean,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "comment.archive", commentId, archived }, options);
  }

  createDependency(
    address: CardAddress,
    revision: number,
    targetId: string,
    relationship: "blocks" | "relates",
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "dependency.create", targetId, relationship }, options);
  }

  archiveDependency(
    address: CardAddress,
    revision: number,
    dependencyId: string,
    archived: boolean,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "dependency.archive", dependencyId, archived }, options);
  }

  setArtifact(
    address: CardAddress,
    revision: number,
    artifactId: string,
    selected: boolean,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "artifact.set", artifactId, selected }, options);
  }

  archiveAttachment(
    address: CardAddress,
    revision: number,
    attachmentId: string,
    archived: boolean,
    options: RequestOptions = {},
  ) {
    return this.command(address, revision, { type: "attachment.archive", attachmentId, archived }, options);
  }

  bulk(address: BoardAddress, input: BulkCardsInput, options: RequestOptions = {}) {
    return this.client.bulkCards(address, input, options.key);
  }
}

export class CatalogApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(address: BoardAddress, options: RequestOptions = {}) {
    return this.client.boardCatalog(address, options.signal);
  }

  get(address: BoardAddress, definitionId: string, options: RequestOptions = {}) {
    return this.client.definition(address, "labels", definitionId, options.signal);
  }

  labels(address: BoardAddress, query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.client.definitions(address, "labels", query, options.signal);
  }

  fields(address: BoardAddress, query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.client.definitions(address, "fields", query, options.signal);
  }

  label(address: BoardAddress, labelId: string, options: RequestOptions = {}) {
    return this.client.definition(address, "labels", labelId, options.signal);
  }

  field(address: BoardAddress, fieldId: string, options: RequestOptions = {}) {
    return this.client.definition(address, "fields", fieldId, options.signal);
  }

  create(address: BoardAddress, definition: CatalogInput, options: RequestOptions = {}) {
    return this.client.createDefinition(address, definition, options.key);
  }

  edit(
    address: BoardAddress,
    definitionId: string,
    revision: number,
    definition: CatalogInput,
    options: RequestOptions = {},
  ) {
    void options;
    return this.client.editDefinition(address, definitionId, revision, definition);
  }

  archive(
    address: BoardAddress,
    definitionId: string,
    revision: number,
    archived: boolean,
    options: RequestOptions = {},
  ) {
    void options;
    return this.client.archiveDefinition(address, definitionId, revision, archived);
  }
}

export class TimelineApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: TracePageQuery = {}, options: RequestOptions = {}) {
    return this.client.traces(workspaceId, query, options.signal);
  }

  iterate(workspaceId: string, query: TracePageQuery = {}, options: RequestOptions = {}) {
    return paginate((before) => this.list(workspaceId, { ...query, ...cursorQuery(before, "before") }, options));
  }

  get(workspaceId: string, traceId: string, options: RequestOptions = {}) {
    return this.client.trace(workspaceId, traceId, options.signal);
  }

  create(workspaceId: string, input: CreateTrace, options: RequestOptions = {}) {
    return this.client.createTrace(workspaceId, withSession(input, options.sessionId), options.key);
  }

  note(
    workspaceId: string,
    kind: TraceKind,
    title: string,
    body: string,
    options: RequestOptions & { references?: CreateTrace["references"] } = {},
  ) {
    return this.create(
      workspaceId,
      {
        kind,
        title,
        body,
        ...(options.references ? { references: options.references } : {}),
      },
      options,
    );
  }

  edit(workspaceId: string, traceId: string, input: EditTrace, options: RequestOptions = {}) {
    void options;
    return this.client.editTrace(workspaceId, traceId, input);
  }

  archive(workspaceId: string, traceId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.archiveTrace(workspaceId, traceId, revision, true);
  }

  restore(workspaceId: string, traceId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.archiveTrace(workspaceId, traceId, revision, false);
  }

  revisions(workspaceId: string, traceId: string, before?: number, options: RequestOptions = {}) {
    return this.client.traceRevisions(workspaceId, traceId, before, options.signal);
  }
}

export class CheckpointsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: CheckpointPageQuery = {}, options: RequestOptions = {}) {
    return this.client.checkpoints(workspaceId, query, options.signal);
  }

  iterate(workspaceId: string, query: CheckpointPageQuery = {}, options: RequestOptions = {}) {
    return paginate((before) => this.list(workspaceId, { ...query, ...cursorQuery(before, "before") }, options));
  }

  latest(
    workspaceId: string,
    query: Pick<CheckpointPageQuery, "actorId" | "sessionId"> = {},
    options: RequestOptions = {},
  ) {
    return this.client.latestCheckpoint(workspaceId, query, options.signal);
  }

  get(workspaceId: string, checkpointId: string, options: RequestOptions = {}) {
    return this.client.checkpoint(workspaceId, checkpointId, options.signal);
  }

  create(workspaceId: string, input: CreateCheckpoint, options: RequestOptions = {}) {
    return this.client.createCheckpoint(workspaceId, withSession(input, options.sessionId), options.key);
  }
}

export class ArtifactsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: ArtifactPageQuery = {}, options: RequestOptions = {}) {
    return this.client.artifacts(workspaceId, query, options.signal);
  }

  iterate(workspaceId: string, query: ArtifactPageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(workspaceId, { ...query, ...cursorQuery(cursor) }, options));
  }

  get(workspaceId: string, artifactId: string, options: RequestOptions = {}) {
    return this.client.artifact(workspaceId, artifactId, options.signal);
  }

  create(workspaceId: string, input: CreateArtifact, options: RequestOptions = {}) {
    return this.client.createArtifact(workspaceId, input, options.key);
  }

  references(workspaceId: string, query: ReferencePageQuery, options: RequestOptions = {}) {
    return this.client.references(workspaceId, query, options.signal);
  }
}

export class TemplatesApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(workspaceId: string, query: TemplatePageQuery = {}, options: RequestOptions = {}) {
    return this.client.templates(workspaceId, query, options.signal);
  }

  iterate(workspaceId: string, query: TemplatePageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(workspaceId, { ...query, ...cursorQuery(cursor) }, options));
  }

  get(workspaceId: string, templateId: string, options: RequestOptions = {}) {
    return this.client.template(workspaceId, templateId, options.signal);
  }

  save(workspaceId: string, input: CreateTemplate, options: RequestOptions = {}) {
    return this.client.saveTemplate(workspaceId, input, options.key);
  }

  apply(workspaceId: string, templateId: string, input: UseTemplate, options: RequestOptions = {}) {
    return this.client.applyTemplate(workspaceId, templateId, input, options.key);
  }

  archive(workspaceId: string, templateId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.archiveTemplate(workspaceId, templateId, revision, true);
  }

  restore(workspaceId: string, templateId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.archiveTemplate(workspaceId, templateId, revision, false);
  }
}

export class AutomationsApi {
  constructor(private readonly client: AgentTraceClient) {}

  list(address: BoardAddress, query: AutomationPageQuery = {}, options: RequestOptions = {}) {
    return this.client.automations(address, query, options.signal);
  }

  iterate(address: BoardAddress, query: AutomationPageQuery = {}, options: RequestOptions = {}) {
    return paginate((cursor) => this.list(address, { ...query, ...cursorQuery(cursor) }, options));
  }

  get(address: BoardAddress, automationId: string, options: RequestOptions = {}) {
    return this.client.automation(address, automationId, options.signal);
  }

  create(address: BoardAddress, input: NewAutomation, options: RequestOptions = {}) {
    return this.client.createAutomation(address, input, options.key);
  }

  edit(address: BoardAddress, automationId: string, input: EditAutomation, options: RequestOptions = {}) {
    void options;
    return this.client.editAutomation(address, automationId, input);
  }

  archive(address: BoardAddress, automationId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.archiveAutomation(address, automationId, revision, true);
  }

  restore(address: BoardAddress, automationId: string, revision: number, options: RequestOptions = {}) {
    void options;
    return this.client.archiveAutomation(address, automationId, revision, false);
  }

  runs(address: BoardAddress, query: AutomationRunQuery = {}, options: RequestOptions = {}) {
    return this.client.automationRuns(address, query, options.signal);
  }
}

export class SearchApi {
  constructor(private readonly client: AgentTraceClient) {}

  run(query: SearchQuery, options: RequestOptions = {}) {
    return this.client.search(query, options.signal);
  }

  iterate(query: SearchQuery, options: RequestOptions = {}) {
    return paginate<SearchResult, string>((cursor) => this.run({ ...query, ...cursorQuery(cursor) }, options));
  }
}

export class HistoryApi {
  constructor(private readonly client: AgentTraceClient) {}

  cursor(workspaceId: string, options: RequestOptions = {}) {
    return this.client.workspaceCursor(workspaceId, options.signal);
  }

  list(workspaceId: string, query: WorkspaceHistoryQuery = {}, options: RequestOptions = {}) {
    return this.client.workspaceHistory(workspaceId, query, options.signal);
  }

  iterate(workspaceId: string, query: WorkspaceHistoryQuery = {}, options: RequestOptions = {}) {
    return paginate((before) => this.list(workspaceId, { ...query, ...cursorQuery(before, "before") }, options));
  }

  get(workspaceId: string, eventId: string, options: RequestOptions = {}) {
    return this.client.workspaceEvent(workspaceId, eventId, options.signal);
  }
}

export class AttachmentsApi {
  constructor(private readonly client: AgentTraceClient) {}

  upload(address: CardAddress, revision: number, file: File, options: RequestOptions = {}) {
    return this.client.uploadAttachment(address, revision, file, options.key);
  }

  download(address: CardAddress, attachmentId: string, options: RequestOptions & { range?: string } = {}) {
    return this.client.downloadAttachment(
      address,
      attachmentId,
      compact({
        range: options.range,
        signal: options.signal,
      }),
    );
  }

  url(address: CardAddress, attachmentId: string, inline = false) {
    return this.client.attachmentUrl(address, attachmentId, inline);
  }
}

export class AgentTrace {
  readonly client: AgentTraceClient;
  readonly actors: ActorsApi;
  readonly workspaces: WorkspacesApi;
  readonly executionHosts: ExecutionHostsApi;
  readonly coordination: CoordinationApi;
  readonly bindings: BindingsApi;
  readonly sessions: SessionsApi;
  readonly tasks: TasksApi;
  readonly channels: ChannelsApi;
  readonly messages: MessagesApi;
  readonly resources: ResourcesApi;
  readonly kanban: KanbanApi;
  readonly boards: BoardsApi;
  readonly lists: ListsApi;
  readonly cards: CardsApi;
  readonly catalog: CatalogApi;
  readonly timeline: TimelineApi;
  readonly checkpoints: CheckpointsApi;
  readonly artifacts: ArtifactsApi;
  readonly templates: TemplatesApi;
  readonly automations: AutomationsApi;
  readonly search: SearchApi;
  readonly history: HistoryApi;
  readonly attachments: AttachmentsApi;

  #capabilities: Capabilities | undefined;

  constructor(options: AgentTraceOptions = {}) {
    this.client = new AgentTraceClient(options.baseUrl ?? "http://127.0.0.1:4310", options.token);
    this.actors = new ActorsApi(this.client);
    this.workspaces = new WorkspacesApi(this.client);
    this.executionHosts = new ExecutionHostsApi(this.client);
    this.coordination = new CoordinationApi(this.client);
    this.bindings = new BindingsApi(this.client);
    this.sessions = new SessionsApi(this.client);
    this.tasks = new TasksApi(this.client);
    this.channels = new ChannelsApi(this.client);
    this.messages = new MessagesApi(this.client);
    this.resources = new ResourcesApi(this.client);
    this.kanban = new KanbanApi(this.client);
    this.boards = new BoardsApi(this.client);
    this.lists = new ListsApi(this.client);
    this.cards = new CardsApi(this.client);
    this.catalog = new CatalogApi(this.client);
    this.timeline = new TimelineApi(this.client);
    this.checkpoints = new CheckpointsApi(this.client);
    this.artifacts = new ArtifactsApi(this.client);
    this.templates = new TemplatesApi(this.client);
    this.automations = new AutomationsApi(this.client);
    this.search = new SearchApi(this.client);
    this.history = new HistoryApi(this.client);
    this.attachments = new AttachmentsApi(this.client);
  }

  static async connect(options: AgentTraceOptions = {}) {
    const sdk = new AgentTrace(options);
    await sdk.ready();
    return sdk;
  }

  get capabilities() {
    return this.#capabilities;
  }

  get actor(): Actor | undefined {
    return this.#capabilities?.actor;
  }

  get permissions(): Capabilities["permissions"] | undefined {
    return this.#capabilities?.permissions;
  }

  async ready(): Promise<Capabilities> {
    this.#capabilities ??= await this.client.capabilities();
    return this.#capabilities;
  }

  async refreshCapabilities(): Promise<Capabilities> {
    this.#capabilities = await this.client.capabilities();
    return this.#capabilities;
  }

  can(permission: Permission) {
    return this.#capabilities?.permissions[permission] ?? false;
  }

  async require(permission: Permission) {
    const capabilities = this.#capabilities ?? (await this.ready());
    if (!capabilities.permissions[permission]) throw new PermissionDeniedError(permission);
  }

  workspace(workspaceId: string) {
    return new WorkspaceScope(this, workspaceId);
  }

  board(address: BoardAddress) {
    return new BoardScope(this.workspace(address.workspaceId), address.boardId);
  }

  list(scope: { workspaceId: string; boardId: string; listId: string }) {
    return new ListScope(this.board({ workspaceId: scope.workspaceId, boardId: scope.boardId }), scope.listId);
  }

  card(address: CardLocation) {
    return new CardScope(this, this.board(address), address.listId, address.cardId);
  }

  watch(workspaceId: string, options: WatchOptions = {}): AsyncGenerator<WorkspaceWatchEvent, void, void> {
    return watchWorkspace(this.client, workspaceId, options);
  }
}

export class WorkspaceScope {
  readonly bindings: WorkspaceBindingsScope;
  readonly sessions: WorkspaceSessionsScope;
  readonly boards: WorkspaceBoardsScope;
  readonly timeline: WorkspaceTimelineScope;
  readonly checkpoints: WorkspaceCheckpointsScope;
  readonly artifacts: WorkspaceArtifactsScope;
  readonly templates: WorkspaceTemplatesScope;
  readonly history: WorkspaceHistoryScope;
  readonly search: WorkspaceSearchScope;

  constructor(
    readonly sdk: AgentTrace,
    readonly workspaceId: string,
    readonly sessionId: string | undefined = undefined,
  ) {
    this.bindings = new WorkspaceBindingsScope(this);
    this.sessions = new WorkspaceSessionsScope(this);
    this.boards = new WorkspaceBoardsScope(this);
    this.timeline = new WorkspaceTimelineScope(this);
    this.checkpoints = new WorkspaceCheckpointsScope(this);
    this.artifacts = new WorkspaceArtifactsScope(this);
    this.templates = new WorkspaceTemplatesScope(this);
    this.history = new WorkspaceHistoryScope(this);
    this.search = new WorkspaceSearchScope(this);
  }

  get(options: RequestOptions = {}) {
    return this.sdk.workspaces.get(this.workspaceId, options);
  }

  edit(input: EditWorkspace, options: RequestOptions = {}) {
    return this.sdk.workspaces.edit(this.workspaceId, input, options);
  }

  archive(revision: number, options: RequestOptions = {}) {
    return this.sdk.workspaces.archive(this.workspaceId, revision, options);
  }

  restore(revision: number, options: RequestOptions = {}) {
    return this.sdk.workspaces.restore(this.workspaceId, revision, options);
  }

  session(sessionId: string) {
    return new WorkspaceScope(this.sdk, this.workspaceId, sessionId);
  }

  board(boardId: string) {
    return new BoardScope(this, boardId);
  }

  list(boardId: string, listId: string) {
    return new ListScope(this.board(boardId), listId);
  }

  card(location: CardLocation) {
    return this.board(location.boardId).list(location.listId).card(location.cardId);
  }

  kanban(boardId?: string, options: RequestOptions = {}) {
    return this.sdk.kanban.snapshot(this.workspaceId, boardId, options);
  }

  watch(options: WatchOptions = {}) {
    return this.sdk.watch(this.workspaceId, options);
  }
}

export class WorkspaceBindingsScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  list(query: PageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.bindings.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: PageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.bindings.iterate(this.workspace.workspaceId, query, options);
  }

  get(bindingId: string, options: RequestOptions = {}) {
    return this.workspace.sdk.bindings.get(this.workspace.workspaceId, bindingId, options);
  }

  create(path: string, options: RequestOptions = {}) {
    return this.workspace.sdk.bindings.create(this.workspace.workspaceId, path, options);
  }

  archive(bindingId: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.bindings.archive(this.workspace.workspaceId, bindingId, revision, options);
  }

  restore(bindingId: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.bindings.restore(this.workspace.workspaceId, bindingId, revision, options);
  }
}

export class WorkspaceSessionsScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  list(query: SessionPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.sessions.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: SessionPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.sessions.iterate(this.workspace.workspaceId, query, options);
  }

  get(sessionId: string, options: RequestOptions = {}) {
    return this.workspace.sdk.sessions.get(this.workspace.workspaceId, sessionId, options);
  }

  start(options: RequestOptions = {}) {
    return this.workspace.sdk.sessions.start(this.workspace.workspaceId, options);
  }

  end(sessionId: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.sessions.end(this.workspace.workspaceId, sessionId, revision, options);
  }
}

export class WorkspaceBoardsScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  list(query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.boards.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.boards.iterate(this.workspace.workspaceId, query, options);
  }

  create(title: string, options: RequestOptions = {}) {
    return this.workspace.sdk.boards.create(this.workspace.workspaceId, title, {
      ...options,
      sessionId: options.sessionId ?? this.workspace.sessionId,
    });
  }

  board(boardId: string) {
    return this.workspace.board(boardId);
  }
}

export class BoardScope {
  readonly lists: BoardListsScope;
  readonly catalog: BoardCatalogScope;
  readonly automations: BoardAutomationsScope;

  constructor(
    readonly workspace: WorkspaceScope,
    readonly boardId: string,
  ) {
    this.lists = new BoardListsScope(this);
    this.catalog = new BoardCatalogScope(this);
    this.automations = new BoardAutomationsScope(this);
  }

  get address(): BoardAddress {
    return { workspaceId: this.workspace.workspaceId, boardId: this.boardId };
  }

  private sessionOptions(options: RequestOptions) {
    return { ...options, sessionId: options.sessionId ?? this.workspace.sessionId };
  }

  get(options: RequestOptions = {}) {
    return this.workspace.sdk.boards.get(this.workspace.workspaceId, this.boardId, options);
  }

  edit(revision: number, title: string, options: RequestOptions = {}) {
    return this.workspace.sdk.boards.edit(
      this.workspace.workspaceId,
      this.boardId,
      revision,
      title,
      this.sessionOptions(options),
    );
  }

  archive(revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.boards.archive(
      this.workspace.workspaceId,
      this.boardId,
      revision,
      this.sessionOptions(options),
    );
  }

  restore(revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.boards.restore(
      this.workspace.workspaceId,
      this.boardId,
      revision,
      this.sessionOptions(options),
    );
  }

  duplicate(title: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.boards.duplicate(this.workspace.workspaceId, this.boardId, title, revision, options);
  }

  snapshot(options: RequestOptions = {}) {
    return this.workspace.sdk.boards.snapshot(this.workspace.workspaceId, this.boardId, options);
  }

  list(listId: string) {
    return new ListScope(this, listId);
  }

  card(listId: string, cardId: string) {
    return this.list(listId).card(cardId);
  }
}

export class BoardListsScope {
  constructor(private readonly board: BoardScope) {}

  list(query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.list(this.board.workspace.workspaceId, this.board.boardId, query, options);
  }

  iterate(query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.iterate(this.board.workspace.workspaceId, this.board.boardId, query, options);
  }

  create(title: string, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.create(this.board.workspace.workspaceId, this.board.boardId, title, {
      ...options,
      sessionId: options.sessionId ?? this.board.workspace.sessionId,
    });
  }

  listById(listId: string) {
    return this.board.list(listId);
  }
}

export class ListScope {
  readonly cards: ListCardsScope;

  constructor(
    readonly board: BoardScope,
    readonly listId: string,
  ) {
    this.cards = new ListCardsScope(this);
  }

  get address(): Extract<KanbanScope, { kind: "list" }> {
    return { kind: "list", workspaceId: this.board.workspace.workspaceId, boardId: this.board.boardId };
  }

  private sessionOptions(options: RequestOptions) {
    return { ...options, sessionId: options.sessionId ?? this.board.workspace.sessionId };
  }

  get(options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.get(
      this.board.workspace.workspaceId,
      this.board.boardId,
      this.listId,
      options,
    );
  }

  edit(revision: number, title: string, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.edit(
      this.board.workspace.workspaceId,
      this.board.boardId,
      this.listId,
      revision,
      title,
      this.sessionOptions(options),
    );
  }

  archive(revision: number, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.archive(
      this.board.workspace.workspaceId,
      this.board.boardId,
      this.listId,
      revision,
      this.sessionOptions(options),
    );
  }

  restore(revision: number, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.restore(
      this.board.workspace.workspaceId,
      this.board.boardId,
      this.listId,
      revision,
      this.sessionOptions(options),
    );
  }

  move(revision: number, beforeId: string | null, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.move(
      this.board.workspace.workspaceId,
      this.board.boardId,
      this.listId,
      revision,
      beforeId,
      this.sessionOptions(options),
    );
  }

  duplicate(title: string, revision: number, options: RequestOptions = {}) {
    return this.board.workspace.sdk.lists.duplicate(
      this.board.workspace.workspaceId,
      this.board.boardId,
      this.listId,
      title,
      revision,
      options,
    );
  }

  card(cardId: string) {
    return new CardScope(this.board.workspace.sdk, this.board, this.listId, cardId);
  }
}

export class ListCardsScope {
  constructor(private readonly scope: ListScope) {}

  list(query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.scope.board.workspace.sdk.cards.list(
      this.scope.board.workspace.workspaceId,
      this.scope.board.boardId,
      this.scope.listId,
      query,
      options,
    );
  }

  iterate(query: KanbanPageQuery = {}, options: RequestOptions = {}) {
    return this.scope.board.workspace.sdk.cards.iterate(
      this.scope.board.workspace.workspaceId,
      this.scope.board.boardId,
      this.scope.listId,
      query,
      options,
    );
  }

  create(title: string, options: RequestOptions = {}) {
    return this.scope.board.workspace.sdk.cards.create(
      this.scope.board.workspace.workspaceId,
      this.scope.board.boardId,
      this.scope.listId,
      title,
      { ...options, sessionId: options.sessionId ?? this.scope.board.workspace.sessionId },
    );
  }

  card(cardId: string) {
    return this.scope.card(cardId);
  }
}

export class CardScope {
  constructor(
    readonly sdk: AgentTrace,
    readonly board: BoardScope,
    readonly listId: string,
    readonly cardId: string,
  ) {}

  get address(): CardAddress {
    return {
      workspaceId: this.board.workspace.workspaceId,
      boardId: this.board.boardId,
      cardId: this.cardId,
    };
  }

  get location(): CardLocation {
    return { ...this.address, listId: this.listId };
  }

  private sessionOptions(options: RequestOptions) {
    return { ...options, sessionId: options.sessionId ?? this.board.workspace.sessionId };
  }

  get(options: RequestOptions = {}) {
    return this.sdk.cards.get(this.location, options);
  }

  edit(revision: number, title: string, options: RequestOptions = {}) {
    return this.sdk.cards.edit(this.location, revision, title, this.sessionOptions(options));
  }

  archive(revision: number, options: RequestOptions = {}) {
    return this.sdk.cards.archive(this.location, revision, this.sessionOptions(options));
  }

  restore(revision: number, options: RequestOptions = {}) {
    return this.sdk.cards.restore(this.location, revision, this.sessionOptions(options));
  }

  move(revision: number, beforeId: string | null, destinationListId?: string, options: RequestOptions = {}) {
    return this.sdk.cards.move(this.location, revision, beforeId, destinationListId, this.sessionOptions(options));
  }

  complete(revision: number, completed = true, options: RequestOptions = {}) {
    return this.sdk.cards.complete(this.location, revision, completed, this.sessionOptions(options));
  }

  duplicate(revision: number, title: string, options: RequestOptions = {}) {
    return this.sdk.cards.duplicate(this.address, revision, title, options);
  }

  details(options: RequestOptions = {}) {
    return this.sdk.cards.details(this.address, options);
  }

  projection(query: CardProjectionQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.projection(this.address, query, options);
  }

  command(revision: number, command: CardCommand, options: RequestOptions = {}) {
    return this.sdk.cards.command(this.address, revision, command, options);
  }

  activity(before?: number, options: RequestOptions = {}) {
    return this.sdk.cards.activity(this.address, before, options);
  }

  checklists(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.checklists(this.address, query, options);
  }

  checklist(checklistId: string, options: RequestOptions = {}) {
    return this.sdk.cards.checklist(this.address, checklistId, options);
  }

  checklistItems(checklistId: string, query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.checklistItems(this.address, checklistId, query, options);
  }

  checklistItem(checklistId: string, itemId: string, options: RequestOptions = {}) {
    return this.sdk.cards.checklistItem(this.address, checklistId, itemId, options);
  }

  comments(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.comments(this.address, query, options);
  }

  comment(commentId: string, options: RequestOptions = {}) {
    return this.sdk.cards.comment(this.address, commentId, options);
  }

  dependencies(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.dependencies(this.address, query, options);
  }

  dependency(dependencyId: string, options: RequestOptions = {}) {
    return this.sdk.cards.dependency(this.address, dependencyId, options);
  }

  attachments(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.attachments(this.address, query, options);
  }

  attachment(attachmentId: string, options: RequestOptions = {}) {
    return this.sdk.cards.attachment(this.address, attachmentId, options);
  }

  labels(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.definitions(this.address, "labels", query, options);
  }

  fields(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.sdk.cards.definitions(this.address, "fields", query, options);
  }

  field(fieldId: string, options: RequestOptions = {}) {
    return this.sdk.cards.field(this.address, fieldId, options);
  }

  uploadAttachment(revision: number, file: File, options: RequestOptions = {}) {
    return this.sdk.cards.uploadAttachment(this.address, revision, file, options);
  }

  downloadAttachment(attachmentId: string, options: RequestOptions & { range?: string } = {}) {
    return this.sdk.cards.downloadAttachment(this.address, attachmentId, options);
  }

  attachmentUrl(attachmentId: string, inline = false) {
    return this.sdk.cards.attachmentUrl(this.address, attachmentId, inline);
  }

  setDescription(
    revision: number,
    value: Extract<CardCommand, { type: "description.set" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.setDescription(this.address, revision, value, options);
  }

  replaceDescriptionBlock(
    revision: number,
    index: number,
    value: Extract<CardCommand, { type: "description.block.replace" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.replaceDescriptionBlock(this.address, revision, index, value, options);
  }

  setDates(revision: number, startDate: string | null, dueDate: string | null, options: RequestOptions = {}) {
    return this.sdk.cards.setDates(this.address, revision, startDate, dueDate, options);
  }

  setCover(
    revision: number,
    value: Extract<CardCommand, { type: "cover.set" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.setCover(this.address, revision, value, options);
  }

  setLabel(revision: number, labelId: string, selected: boolean, options: RequestOptions = {}) {
    return this.sdk.cards.setLabel(this.address, revision, labelId, selected, options);
  }

  setField(
    revision: number,
    fieldId: string,
    value: Extract<CardCommand, { type: "field.set" }>["value"],
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.setField(this.address, revision, fieldId, value, options);
  }

  createChecklist(revision: number, title: string, options: RequestOptions = {}) {
    return this.sdk.cards.createChecklist(this.address, revision, title, options);
  }

  editChecklist(revision: number, checklistId: string, title: string, options: RequestOptions = {}) {
    return this.sdk.cards.editChecklist(this.address, revision, checklistId, title, options);
  }

  archiveChecklist(revision: number, checklistId: string, archived: boolean, options: RequestOptions = {}) {
    return this.sdk.cards.archiveChecklist(this.address, revision, checklistId, archived, options);
  }

  createChecklistItem(revision: number, checklistId: string, title: string, options: RequestOptions = {}) {
    return this.sdk.cards.createChecklistItem(this.address, revision, checklistId, title, options);
  }

  editChecklistItem(
    revision: number,
    checklistId: string,
    itemId: string,
    title: string,
    completed: boolean,
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.editChecklistItem(this.address, revision, checklistId, itemId, title, completed, options);
  }

  archiveChecklistItem(
    revision: number,
    checklistId: string,
    itemId: string,
    archived: boolean,
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.archiveChecklistItem(this.address, revision, checklistId, itemId, archived, options);
  }

  moveChecklistItem(
    revision: number,
    checklistId: string,
    itemId: string,
    beforeId: string | null,
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.moveChecklistItem(this.address, revision, checklistId, itemId, beforeId, options);
  }

  createComment(revision: number, body: string, mentionIds: string[] = [], options: RequestOptions = {}) {
    return this.sdk.cards.createComment(this.address, revision, body, mentionIds, options);
  }

  editComment(
    revision: number,
    commentId: string,
    body: string,
    mentionIds: string[] = [],
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.editComment(this.address, revision, commentId, body, mentionIds, options);
  }

  archiveComment(revision: number, commentId: string, archived: boolean, options: RequestOptions = {}) {
    return this.sdk.cards.archiveComment(this.address, revision, commentId, archived, options);
  }

  createDependency(
    revision: number,
    targetId: string,
    relationship: "blocks" | "relates",
    options: RequestOptions = {},
  ) {
    return this.sdk.cards.createDependency(this.address, revision, targetId, relationship, options);
  }

  archiveDependency(revision: number, dependencyId: string, archived: boolean, options: RequestOptions = {}) {
    return this.sdk.cards.archiveDependency(this.address, revision, dependencyId, archived, options);
  }

  setArtifact(revision: number, artifactId: string, selected: boolean, options: RequestOptions = {}) {
    return this.sdk.cards.setArtifact(this.address, revision, artifactId, selected, options);
  }

  archiveAttachment(revision: number, attachmentId: string, archived: boolean, options: RequestOptions = {}) {
    return this.sdk.cards.archiveAttachment(this.address, revision, attachmentId, archived, options);
  }
}

export class BoardCatalogScope {
  constructor(private readonly board: BoardScope) {}

  list(options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.list(this.board.address, options);
  }

  labels(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.labels(this.board.address, query, options);
  }

  fields(query: CardResourcesQuery = {}, options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.fields(this.board.address, query, options);
  }

  label(labelId: string, options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.label(this.board.address, labelId, options);
  }

  field(fieldId: string, options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.field(this.board.address, fieldId, options);
  }

  create(input: CatalogInput, options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.create(this.board.address, input, options);
  }

  edit(definitionId: string, revision: number, input: CatalogInput, options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.edit(this.board.address, definitionId, revision, input, options);
  }

  archive(definitionId: string, revision: number, archived: boolean, options: RequestOptions = {}) {
    return this.board.workspace.sdk.catalog.archive(this.board.address, definitionId, revision, archived, options);
  }
}

export class BoardAutomationsScope {
  constructor(private readonly board: BoardScope) {}

  list(query: AutomationPageQuery = {}, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.list(this.board.address, query, options);
  }

  iterate(query: AutomationPageQuery = {}, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.iterate(this.board.address, query, options);
  }

  get(automationId: string, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.get(this.board.address, automationId, options);
  }

  create(input: NewAutomation, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.create(this.board.address, input, options);
  }

  edit(automationId: string, input: EditAutomation, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.edit(this.board.address, automationId, input, options);
  }

  archive(automationId: string, revision: number, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.archive(this.board.address, automationId, revision, options);
  }

  restore(automationId: string, revision: number, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.restore(this.board.address, automationId, revision, options);
  }

  runs(query: AutomationRunQuery = {}, options: RequestOptions = {}) {
    return this.board.workspace.sdk.automations.runs(this.board.address, query, options);
  }
}

export class WorkspaceTimelineScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  list(query: TracePageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: TracePageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.iterate(this.workspace.workspaceId, query, options);
  }

  get(traceId: string, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.get(this.workspace.workspaceId, traceId, options);
  }

  create(input: CreateTrace, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.create(this.workspace.workspaceId, input, {
      ...options,
      sessionId: options.sessionId ?? this.workspace.sessionId,
    });
  }

  note(
    kind: TraceKind,
    title: string,
    body: string,
    options: RequestOptions & { references?: CreateTrace["references"] } = {},
  ) {
    return this.workspace.sdk.timeline.note(this.workspace.workspaceId, kind, title, body, {
      ...options,
      sessionId: options.sessionId ?? this.workspace.sessionId,
    });
  }

  edit(traceId: string, input: EditTrace, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.edit(this.workspace.workspaceId, traceId, input, options);
  }

  archive(traceId: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.archive(this.workspace.workspaceId, traceId, revision, options);
  }

  restore(traceId: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.restore(this.workspace.workspaceId, traceId, revision, options);
  }

  revisions(traceId: string, before?: number, options: RequestOptions = {}) {
    return this.workspace.sdk.timeline.revisions(this.workspace.workspaceId, traceId, before, options);
  }
}

export class WorkspaceCheckpointsScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  list(query: CheckpointPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.checkpoints.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: CheckpointPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.checkpoints.iterate(this.workspace.workspaceId, query, options);
  }

  latest(query: Pick<CheckpointPageQuery, "actorId" | "sessionId"> = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.checkpoints.latest(this.workspace.workspaceId, query, options);
  }

  get(checkpointId: string, options: RequestOptions = {}) {
    return this.workspace.sdk.checkpoints.get(this.workspace.workspaceId, checkpointId, options);
  }

  create(input: CreateCheckpoint, options: RequestOptions = {}) {
    return this.workspace.sdk.checkpoints.create(this.workspace.workspaceId, input, {
      ...options,
      sessionId: options.sessionId ?? this.workspace.sessionId,
    });
  }
}

export class WorkspaceArtifactsScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  list(query: ArtifactPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.artifacts.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: ArtifactPageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.artifacts.iterate(this.workspace.workspaceId, query, options);
  }

  get(artifactId: string, options: RequestOptions = {}) {
    return this.workspace.sdk.artifacts.get(this.workspace.workspaceId, artifactId, options);
  }

  create(input: CreateArtifact, options: RequestOptions = {}) {
    return this.workspace.sdk.artifacts.create(this.workspace.workspaceId, input, options);
  }

  references(query: ReferencePageQuery, options: RequestOptions = {}) {
    return this.workspace.sdk.artifacts.references(this.workspace.workspaceId, query, options);
  }
}

export class WorkspaceTemplatesScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  list(query: TemplatePageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.templates.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: TemplatePageQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.templates.iterate(this.workspace.workspaceId, query, options);
  }

  get(templateId: string, options: RequestOptions = {}) {
    return this.workspace.sdk.templates.get(this.workspace.workspaceId, templateId, options);
  }

  save(input: CreateTemplate, options: RequestOptions = {}) {
    return this.workspace.sdk.templates.save(this.workspace.workspaceId, input, options);
  }

  apply(templateId: string, input: UseTemplate, options: RequestOptions = {}) {
    return this.workspace.sdk.templates.apply(this.workspace.workspaceId, templateId, input, options);
  }

  archive(templateId: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.templates.archive(this.workspace.workspaceId, templateId, revision, options);
  }

  restore(templateId: string, revision: number, options: RequestOptions = {}) {
    return this.workspace.sdk.templates.restore(this.workspace.workspaceId, templateId, revision, options);
  }
}

export class WorkspaceHistoryScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  cursor(options: RequestOptions = {}) {
    return this.workspace.sdk.history.cursor(this.workspace.workspaceId, options);
  }

  list(query: WorkspaceHistoryQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.history.list(this.workspace.workspaceId, query, options);
  }

  iterate(query: WorkspaceHistoryQuery = {}, options: RequestOptions = {}) {
    return this.workspace.sdk.history.iterate(this.workspace.workspaceId, query, options);
  }

  get(eventId: string, options: RequestOptions = {}) {
    return this.workspace.sdk.history.get(this.workspace.workspaceId, eventId, options);
  }
}

export class WorkspaceSearchScope {
  constructor(private readonly workspace: WorkspaceScope) {}

  run(query: Omit<SearchQuery, "workspaceId">, options: RequestOptions = {}) {
    return this.workspace.sdk.search.run({ ...query, workspaceId: this.workspace.workspaceId }, options);
  }

  iterate(query: Omit<SearchQuery, "workspaceId">, options: RequestOptions = {}) {
    return this.workspace.sdk.search.iterate({ ...query, workspaceId: this.workspace.workspaceId }, options);
  }
}
