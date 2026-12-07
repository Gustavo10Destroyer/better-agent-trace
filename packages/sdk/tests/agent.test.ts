import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import type {
  Automation,
  CardAttachment,
  CardDetails,
  CatalogEntry,
  Checkpoint,
  KanbanBoard,
  KanbanCard,
  KanbanList,
  KanbanSnapshot,
  Session,
  Template,
  Trace,
  Workspace,
} from "@agent-trace/contracts";
import { AgentTrace } from "../src/sdk.js";
import { createApp } from "../../../apps/server/src/app.js";
import { readHostToken } from "../../../apps/server/src/infra/database.js";
import { executeTool } from "../src/agent/execute.js";
import { AgentTraceRuntime } from "../src/agent/runtime.js";
import type { AgentSessionStorage } from "../src/agent/runtime.js";
import { tools } from "../src/agent/tools/index.js";

interface Page<T> {
  items: T[];
  nextCursor: unknown;
}

interface EventSummary {
  type: string;
  entityId: string;
  sessionId: string | null;
}

interface ArtifactRecord {
  id: string;
  metadata: Record<string, unknown>;
}

let directory: string;
let app: Awaited<ReturnType<typeof createApp>>;
let baseUrl: string;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-agent-"));
  app = await createApp({ dataDir: directory, port: 0 });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterEach(async () => {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
});

function memoryStorage(): AgentSessionStorage & { keys(): Promise<string[]> } {
  const values = new Map<string, unknown>();
  return {
    async get(key) {
      return values.get(key);
    },
    async set(key, value) {
      values.set(key, value);
    },
    async remove(key) {
      values.delete(key);
    },
    async scan({ prefix, after, limit = 100 }) {
      const keys = [...values.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = after ? keys.findIndex((key) => key > after) : 0;
      const selected = start < 0 ? [] : keys.slice(start, start + limit);
      const entries = selected.map((key) => ({ key, value: values.get(key) }));
      const next = start >= 0 && start + selected.length < keys.length ? selected.at(-1) : undefined;
      return next ? { entries, next } : { entries };
    },
    async keys() {
      return [...values.keys()].sort();
    },
  };
}

async function toolCall<T>(runtime: AgentTraceRuntime, sessionKey: string, name: string, input: unknown): Promise<T> {
  const tool = tools.find((entry) => entry.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}.`);
  const signal = new AbortController().signal;
  const output = await executeTool(
    tool,
    input,
    { runtime, sessionKey, signal, progress: async () => {} },
    runtime.options.baseUrl,
  );
  return JSON.parse(output.content) as T;
}

it("drives the full workspace through typed tools and an automatic session", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const registered = await host.actors.register({ name: "shared runtime" });
  const storage = memoryStorage();
  const runtime = new AgentTraceRuntime(
    {
      baseUrl,
      token: registered.token,
      autoSession: true,
    },
    storage,
    directory,
  );
  const sessionKey = "host:integration";

  const workspace = await toolCall<Workspace>(runtime, sessionKey, "workspace", {
    action: "create",
    name: "Runtime workspace",
    description: "Created through the shared runtime.",
  });
  await host.bindings.create(workspace.id, directory);

  const status = await toolCall<{
    actor: { id: string };
    workspace: { id: string; source: string };
    session: unknown;
  }>(runtime, sessionKey, "context", { action: "status" });
  expect(status.actor.id).toBe(registered.actor.id);
  expect(status.workspace).toMatchObject({ id: workspace.id, source: "binding" });
  expect(status.session).toBeNull();

  const board = await toolCall<KanbanBoard>(runtime, sessionKey, "board", {
    action: "create",
    title: "Runtime board",
  });
  const list = await toolCall<KanbanList>(runtime, sessionKey, "list", {
    action: "create",
    boardId: board.id,
    title: "Backlog",
  });
  const card = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Runtime card",
  });

  expect(card).toMatchObject({ parentId: list.id, revision: 1 });
  const keys = await storage.keys();
  expect(keys).toHaveLength(1);
  const binding = (await storage.get(keys[0]!)) as { sessionId: string };

  const idempotencyKey = randomUUID();
  const first = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Idempotent card",
    idempotencyKey,
  });
  const second = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Idempotent card",
    idempotencyKey,
  });
  expect(second.id).toBe(first.id);

  const commented = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "comment_create",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: card.revision,
    body: "Runtime comment",
  });
  const checklisted = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "checklist_create",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: commented.revision,
    title: "Acceptance",
  });
  const details = await toolCall<{ checklists: { id: string }[] }>(runtime, sessionKey, "card", {
    action: "details",
    boardId: board.id,
    cardId: card.id,
  });
  const checklist = details.checklists[0]!;
  const item = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "checklist_item_create",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: checklisted.revision,
    checklistId: checklist.id,
    title: "Reads back",
  });
  const label = await toolCall<{ id: string }>(runtime, sessionKey, "board", {
    action: "catalog_create",
    boardId: board.id,
    definition: { kind: "label", title: "Ready", color: "#4f46e5" },
  });
  const labeled = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "label_set",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: item.revision,
    labelId: label.id,
    selected: true,
  });

  const source = join(directory, "note.txt");
  writeFileSync(source, "Runtime attachment\n");
  const uploaded = await toolCall<{ card: KanbanCard; attachment: CardAttachment }>(runtime, sessionKey, "card", {
    action: "attachment_upload",
    boardId: board.id,
    cardId: card.id,
    revision: labeled.revision,
    path: source,
  });
  expect(uploaded.attachment).toMatchObject({ name: "note.txt", size: 19, mime: "application/octet-stream" });
  const target = join(directory, "downloaded.txt");
  await toolCall(runtime, sessionKey, "card", {
    action: "attachment_download",
    boardId: board.id,
    cardId: card.id,
    attachmentId: uploaded.attachment.id,
    path: target,
  });
  expect(readFileSync(target, "utf8")).toBe("Runtime attachment\n");

  const template = await toolCall<Template>(runtime, sessionKey, "template", {
    action: "save",
    title: "Runtime template",
    revision: uploaded.card.revision,
    source: { kind: "card", boardId: board.id, cardId: card.id },
  });
  const fromTemplate = await toolCall<KanbanCard>(runtime, sessionKey, "template", {
    action: "apply",
    templateId: template.id,
    title: "From template",
    revision: template.revision,
    destination: { boardId: board.id, listId: list.id },
  });
  expect(fromTemplate.title).toBe("From template");

  const trace = await toolCall<Trace>(runtime, sessionKey, "knowledge", {
    action: "note",
    kind: "decision",
    title: "Runtime note",
    body: "Written through the shared runtime.",
    references: [{ kind: "card", id: card.id }],
  });
  expect(trace.sessionId).toBe(binding.sessionId);
  expect(trace.referenceViews).toMatchObject([{ kind: "card", id: card.id }]);

  const checkpoint = await toolCall<Checkpoint>(runtime, sessionKey, "knowledge", {
    action: "checkpoint_create",
    objective: "Verify the runtime",
    currentStatus: "Tools work",
    nextSteps: "Publish the runtime",
    blockers: "",
  });
  expect(checkpoint.sessionId).toBe(binding.sessionId);
  expect(
    await toolCall<Checkpoint | null>(runtime, sessionKey, "knowledge", {
      action: "checkpoint_latest",
    }),
  ).toMatchObject({ id: checkpoint.id });

  const artifact = await toolCall<ArtifactRecord>(runtime, sessionKey, "knowledge", {
    action: "artifact_create",
    namespace: "runtime",
    type: "report",
    externalId: "runtime-run",
    title: "Runtime report",
  });
  expect(artifact).toMatchObject({ namespace: "runtime", metadata: {} });
  expect(
    await toolCall<Page<unknown>>(runtime, sessionKey, "knowledge", {
      action: "artifact_references",
      kind: "card",
    }),
  ).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: card.id })]) });

  const search = await toolCall<Page<{ id: string }>>(runtime, sessionKey, "knowledge", {
    action: "search",
    q: "Runtime card",
  });
  expect(search.items).toMatchObject([{ id: card.id }]);

  const history = await toolCall<Page<EventSummary>>(runtime, sessionKey, "knowledge", {
    action: "history_list",
    limit: 100,
  });
  expect(history.items).toContainEqual(
    expect.objectContaining({ type: "card.created", entityId: card.id, sessionId: binding.sessionId }),
  );

  const automation = await toolCall<Automation>(runtime, sessionKey, "automation", {
    action: "create",
    boardId: board.id,
    title: "Complete on move",
    definition: {
      trigger: { type: "card_moved", listId: list.id },
      conditions: [],
      actions: [{ type: "complete", completed: true }],
    },
  });
  expect(
    await toolCall<Page<Automation>>(runtime, sessionKey, "automation", {
      action: "list",
      boardId: board.id,
    }),
  ).toMatchObject({ items: [expect.objectContaining({ id: automation.id })] });
  expect(
    await toolCall<Page<unknown>>(runtime, sessionKey, "automation", {
      action: "runs",
      boardId: board.id,
    }),
  ).toMatchObject({ items: [] });

  const ended = await toolCall<Session>(runtime, sessionKey, "context", { action: "session_end" });
  expect(ended.endedAt).not.toBeNull();
  expect(await toolCall(runtime, sessionKey, "context", { action: "session_current" })).toBeNull();
});

it("recovers old OpenCode bindings and respects explicit sessions without opening unused ones", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const workspace = await host.workspaces.create({ name: "Session bindings" });
  const registered = await host.actors.register({ name: "OpenCode" });
  const agent = await AgentTrace.connect({ baseUrl, token: registered.token });
  const legacy = await agent.sessions.start(workspace.id);
  const other = await agent.sessions.start(workspace.id);
  const storage = memoryStorage();
  const sessionKey = "existing-conversation";
  await storage.set(`agent-trace/session/${workspace.id}/${sessionKey}`, {
    openCodeSessionId: sessionKey,
    workspaceId: workspace.id,
    sessionId: legacy.id,
    actorId: legacy.actorId,
    startedAt: legacy.startedAt,
  });
  const runtime = new AgentTraceRuntime(
    { baseUrl, token: registered.token, workspaceId: workspace.id, autoSession: true },
    storage,
    directory,
  );
  const note = (key: string, title: string, sessionId?: string) =>
    toolCall<Trace>(runtime, key, "knowledge", {
      action: "note",
      kind: "discovery",
      title,
      body: "A note.",
      sessionId,
    });
  expect((await note(sessionKey, "Recovered note")).sessionId).toBe(legacy.id);
  expect((await note("unbound-conversation", "Explicit note", other.id)).sessionId).toBe(other.id);
  expect(await runtime.currentSession("unbound-conversation", workspace.id)).toBeUndefined();
  await toolCall(runtime, sessionKey, "context", { action: "session_start", sessionId: other.id });
  await toolCall(runtime, sessionKey, "context", { action: "session_end", sessionId: legacy.id });
  expect((await note(sessionKey, "Attached note")).sessionId).toBe(other.id);
  expect((await agent.sessions.list(workspace.id)).items).toHaveLength(2);

  const notes = await toolCall<Page<Trace>>(runtime, sessionKey, "knowledge", { action: "timeline_list" });
  expect(notes.items.map(({ title }) => title)).toEqual(["Attached note", "Explicit note", "Recovered note"]);
});

it("covers card content, catalog, lists, templates, automations and history", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const workspace = await host.workspaces.create({ name: "Content" });
  await host.bindings.create(workspace.id, directory);
  const registered = await host.actors.register({ name: "Content agent" });
  const runtime = new AgentTraceRuntime(
    { baseUrl, token: registered.token, autoSession: true },
    memoryStorage(),
    directory,
  );
  const sessionKey = "host:content";
  const call = <T>(name: string, input: unknown) => toolCall<T>(runtime, sessionKey, name, input);

  const board = await call<KanbanBoard>("board", { action: "create", title: "Content board" });
  const backlog = await call<KanbanList>("list", { action: "create", boardId: board.id, title: "Backlog" });
  const done = await call<KanbanList>("list", { action: "create", boardId: board.id, title: "Done" });
  const card = await call<KanbanCard>("card", {
    action: "create",
    boardId: board.id,
    listId: backlog.id,
    title: "Content card",
  });
  const detailsOf = (cardId: string) => call<CardDetails>("card", { action: "details", boardId: board.id, cardId });

  let current = await call<KanbanCard>("card", {
    action: "description_set",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: card.revision,
    markdown: "## Contexto\n\nValidar a API.",
  });
  const projection = await call<{ description: { markdown: string } | null }>("card", {
    action: "projection",
    boardId: board.id,
    cardId: card.id,
    include: ["description"],
    view: "full",
  });
  expect(projection.description?.markdown).toContain("Contexto");

  current = await call<KanbanCard>("card", {
    action: "dates_set",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    startDate: "2026-12-01",
    dueDate: "2026-12-10",
  });
  current = await call<KanbanCard>("card", {
    action: "cover_set",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    cover: { kind: "color", color: "#4f46e5" },
  });

  const label = await call<CatalogEntry>("board", {
    action: "catalog_create",
    boardId: board.id,
    definition: { kind: "label", title: "Ready", color: "#4f46e5" },
  });
  const field = await call<CatalogEntry>("board", {
    action: "catalog_create",
    boardId: board.id,
    definition: { kind: "field", title: "Weight", fieldType: "number", options: [] },
  });
  current = await call<KanbanCard>("card", {
    action: "label_set",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    labelId: label.id,
    selected: true,
  });
  current = await call<KanbanCard>("card", {
    action: "field_set",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    fieldId: field.id,
    value: 3,
  });
  expect((await detailsOf(card.id)).fields[field.id]).toBe(3);

  current = await call<KanbanCard>("card", {
    action: "checklist_create",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    title: "Acceptance",
  });
  let details = await detailsOf(card.id);
  const checklist = details.checklists.find((entry) => entry.title === "Acceptance");
  if (!checklist) throw new Error("Checklist was not created.");
  current = await call<KanbanCard>("card", {
    action: "checklist_item_create",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    checklistId: checklist.id,
    title: "Read back",
  });
  details = await detailsOf(card.id);
  const item = details.checklists.find((entry) => entry.id === checklist.id)?.items[0];
  if (!item) throw new Error("Checklist item was not created.");
  current = await call<KanbanCard>("card", {
    action: "checklist_item_edit",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    checklistId: checklist.id,
    itemId: item.id,
    title: "Reads back",
    completed: true,
  });
  current = await call<KanbanCard>("card", {
    action: "checklist_item_move",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    checklistId: checklist.id,
    itemId: item.id,
    beforeId: null,
  });

  current = await call<KanbanCard>("card", {
    action: "comment_create",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    body: "First comment",
  });
  details = await detailsOf(card.id);
  const comment = details.comments[0];
  if (!comment) throw new Error("Comment was not created.");
  current = await call<KanbanCard>("card", {
    action: "comment_edit",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    commentId: comment.id,
    body: "Edited comment",
  });
  current = await call<KanbanCard>("card", {
    action: "comment_archive",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    commentId: comment.id,
  });
  const comments = await call<Page<{ id: string }>>("card", {
    action: "comment_list",
    boardId: board.id,
    cardId: card.id,
    status: "archived",
  });
  expect(comments.items).toMatchObject([{ id: comment.id }]);
  expect(
    await call<{ body: string }>("card", {
      action: "comment_get",
      boardId: board.id,
      cardId: card.id,
      commentId: comment.id,
    }),
  ).toMatchObject({ body: "Edited comment" });

  const blocked = await call<KanbanCard>("card", {
    action: "create",
    boardId: board.id,
    listId: backlog.id,
    title: "Blocked card",
  });
  current = await call<KanbanCard>("card", {
    action: "dependency_create",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    targetId: blocked.id,
    relationship: "relates",
  });
  const dependencies = await call<Page<{ id: string; targetId: string }>>("card", {
    action: "dependency_list",
    boardId: board.id,
    cardId: card.id,
  });
  const dependency = dependencies.items.find((entry) => entry.targetId === blocked.id);
  if (!dependency) throw new Error("Dependency was not created.");
  current = await call<KanbanCard>("card", {
    action: "dependency_archive",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: current.revision,
    dependencyId: dependency.id,
  });

  const duplicated = await call<KanbanCard>("card", {
    action: "duplicate",
    boardId: board.id,
    cardId: card.id,
    revision: current.revision,
    title: "Content copy",
  });
  expect(duplicated.title).toBe("Content copy");

  details = await detailsOf(card.id);
  const blockedDetails = await detailsOf(blocked.id);
  const bulk = await call<{ cards: KanbanCard[] }>("card", {
    action: "bulk",
    boardId: board.id,
    bulkAction: { type: "complete", completed: true },
    cards: [
      { id: card.id, revision: details.card.revision },
      { id: blocked.id, revision: blockedDetails.card.revision },
    ],
  });
  expect(bulk.cards.every((entry) => entry.completed)).toBe(true);

  details = await detailsOf(card.id);
  current = await call<KanbanCard>("card", {
    action: "move",
    boardId: board.id,
    listId: backlog.id,
    cardId: card.id,
    revision: details.card.revision,
    destinationListId: done.id,
    beforeId: null,
  });
  expect(current.parentId).toBe(done.id);
  current = await call<KanbanCard>("card", {
    action: "complete",
    boardId: board.id,
    listId: done.id,
    cardId: card.id,
    revision: current.revision,
    completed: false,
  });
  current = await call<KanbanCard>("card", {
    action: "archive",
    boardId: board.id,
    listId: done.id,
    cardId: card.id,
    revision: current.revision,
  });
  expect(current.archivedAt).not.toBeNull();
  current = await call<KanbanCard>("card", {
    action: "restore",
    boardId: board.id,
    listId: done.id,
    cardId: card.id,
    revision: current.revision,
  });
  expect(current.archivedAt).toBeNull();

  const renamed = await call<KanbanList>("list", {
    action: "edit",
    boardId: board.id,
    listId: backlog.id,
    revision: backlog.revision,
    title: "Inbox",
  });
  await call<KanbanList>("list", {
    action: "move",
    boardId: board.id,
    listId: done.id,
    revision: done.revision,
    beforeId: backlog.id,
  });
  await call<KanbanList>("list", {
    action: "duplicate",
    boardId: board.id,
    listId: backlog.id,
    revision: renamed.revision,
    title: "Inbox copy",
  });
  const doneCards = await call<Page<KanbanCard>>("list", {
    action: "cards",
    boardId: board.id,
    listId: done.id,
  });
  expect(doneCards.items.some((entry) => entry.id === card.id)).toBe(true);

  const snapshot = await call<KanbanSnapshot>("board", { action: "snapshot", boardId: board.id });
  expect(snapshot.lanes.length).toBeGreaterThanOrEqual(3);

  const latestBoard = await call<KanbanBoard>("board", { action: "get", boardId: board.id });
  const boardTemplate = await call<Template>("template", {
    action: "save",
    title: "Board template",
    revision: latestBoard.revision,
    source: { kind: "board", boardId: board.id },
  });
  const applied = await call<KanbanBoard>("template", {
    action: "apply",
    templateId: boardTemplate.id,
    title: "Board from template",
    revision: boardTemplate.revision,
  });
  expect(applied.title).toBe("Board from template");
  const templates = await call<Page<Template>>("template", { action: "list" });
  expect(templates.items).toContainEqual(expect.objectContaining({ id: boardTemplate.id }));
  const archivedTemplate = await call<Template>("template", {
    action: "archive",
    templateId: boardTemplate.id,
    revision: boardTemplate.revision,
  });
  const restoredTemplate = await call<Template>("template", {
    action: "restore",
    templateId: boardTemplate.id,
    revision: archivedTemplate.revision,
  });
  expect(restoredTemplate.archivedAt).toBeNull();

  const automation = await call<Automation>("automation", {
    action: "create",
    boardId: board.id,
    title: "Complete on move",
    definition: {
      trigger: { type: "card_moved", listId: done.id },
      conditions: [],
      actions: [{ type: "complete", completed: true }],
    },
  });
  const editedAutomation = await call<Automation>("automation", {
    action: "edit",
    boardId: board.id,
    automationId: automation.id,
    revision: automation.revision,
    enabled: false,
  });
  const archivedAutomation = await call<Automation>("automation", {
    action: "archive",
    boardId: board.id,
    automationId: automation.id,
    revision: editedAutomation.revision,
  });
  const restoredAutomation = await call<Automation>("automation", {
    action: "restore",
    boardId: board.id,
    automationId: automation.id,
    revision: archivedAutomation.revision,
  });
  expect(restoredAutomation.archivedAt).toBeNull();
  expect(await call<Page<unknown>>("automation", { action: "runs", boardId: board.id })).toMatchObject({ items: [] });

  const trace = await call<Trace>("knowledge", {
    action: "note",
    kind: "discovery",
    title: "Content discovered",
    body: "Exercise the remaining knowledge tools.",
  });
  const listedTrace = await call<{ items: { id: string }[] }>("knowledge", {
    action: "timeline_list",
    kind: "discovery",
  });
  expect(listedTrace.items).toContainEqual(expect.objectContaining({ id: trace.id }));
  const editedTrace = await call<Trace>("knowledge", {
    action: "timeline_edit",
    traceId: trace.id,
    revision: trace.revision,
    kind: "conclusion",
    title: "Content concluded",
    body: "Everything is covered.",
    references: [],
  });
  const revisions = await call<{ items: { revision: number }[] }>("knowledge", {
    action: "timeline_revisions",
    traceId: trace.id,
  });
  expect(revisions.items.map((entry) => entry.revision)).toEqual(expect.arrayContaining([trace.revision]));
  const archivedTrace = await call<Trace>("knowledge", {
    action: "timeline_archive",
    traceId: trace.id,
    revision: editedTrace.revision,
  });
  const restoredTrace = await call<Trace>("knowledge", {
    action: "timeline_restore",
    traceId: trace.id,
    revision: archivedTrace.revision,
  });
  expect(restoredTrace.archivedAt).toBeNull();

  const artifact = await call<ArtifactRecord>("knowledge", {
    action: "artifact_create",
    namespace: "runtime",
    type: "report",
    externalId: "content-run",
    title: "Content report",
    metadata: { cards: 2 },
  });
  expect(await call<ArtifactRecord>("knowledge", { action: "artifact_get", artifactId: artifact.id })).toMatchObject({
    id: artifact.id,
    metadata: { cards: 2 },
  });
  expect(
    await call<Page<{ id: string }>>("knowledge", { action: "artifact_list", namespace: "runtime" }),
  ).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: artifact.id })]) });

  const cursor = await call<{ sequence: number }>("knowledge", { action: "history_cursor" });
  expect(cursor.sequence).toBeGreaterThan(0);
  const history = await call<{ items: { eventId: string; entityId: string }[] }>("knowledge", {
    action: "history_list",
    entityId: card.id,
    limit: 100,
  });
  expect(history.items.length).toBeGreaterThan(0);
  const event = history.items[0];
  if (!event) throw new Error("No history event was recorded.");
  expect(
    await call<{ eventId: string; entityId: string }>("knowledge", {
      action: "history_get",
      eventId: event.eventId,
    }),
  ).toMatchObject({ entityId: card.id });

  const happened = await call<{ binding: { sessionId: string }; session: Session }>("context", {
    action: "session_current",
  });
  expect(await call<Session>("context", { action: "session_get", sessionId: happened.session.id })).toMatchObject({
    id: happened.session.id,
  });
  expect(await call<Page<Session>>("context", { action: "session_list", state: "active" })).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({ id: happened.session.id })]),
  });
  expect(await call<{ workspace: { id: string } }>("context", { action: "resolve", path: directory })).toMatchObject({
    workspace: { id: workspace.id },
  });

  const fetchedWorkspace = await call<Workspace>("workspace", { action: "get" });
  const editedWorkspace = await call<Workspace>("workspace", {
    action: "edit",
    revision: fetchedWorkspace.revision,
    description: "Exercised by the shared runtime tests.",
  });
  expect(editedWorkspace.description).toBe("Exercised by the shared runtime tests.");
  expect(await call<Page<{ path: string }>>("workspace", { action: "bindings" })).toMatchObject({
    items: expect.arrayContaining([expect.objectContaining({ path: directory })]),
  });
});

it("turns stale revisions and missing resources into actionable tool errors", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const workspace = await host.workspaces.create({ name: "Errors" });
  await host.bindings.create(workspace.id, directory);
  const registered = await host.actors.register({ name: "Error agent" });
  const runtime = new AgentTraceRuntime(
    { baseUrl, token: registered.token, autoSession: true },
    memoryStorage(),
    directory,
  );
  const sessionKey = "host:errors";

  const board = await toolCall<KanbanBoard>(runtime, sessionKey, "board", {
    action: "create",
    title: "Errors",
  });
  const list = await toolCall<KanbanList>(runtime, sessionKey, "list", {
    action: "create",
    boardId: board.id,
    title: "Backlog",
  });
  const card = await toolCall<KanbanCard>(runtime, sessionKey, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Conflict",
  });
  await toolCall(runtime, sessionKey, "card", {
    action: "edit",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: card.revision,
    title: "First edit",
  });

  await expect(
    toolCall(runtime, sessionKey, "card", {
      action: "edit",
      boardId: board.id,
      listId: list.id,
      cardId: card.id,
      revision: card.revision,
      title: "Stale edit",
    }),
  ).rejects.toThrow(/latest revision|current revision|conflict/i);

  await expect(
    toolCall(runtime, sessionKey, "card", {
      action: "details",
      boardId: board.id,
      cardId: randomUUID(),
    }),
  ).rejects.toMatchObject({ metadata: { status: 404 } });
  await expect(
    toolCall(runtime, sessionKey, "card", {
      action: "details",
      boardId: board.id,
      cardId: randomUUID(),
    }),
  ).rejects.toThrow(/resource id.*workspace scope.*archived/i);
});

it("resolves an execution host binding and restores a session on the configured host", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const { actor, token } = await host.actors.register({ name: "Remote builder" });
  const workspace = await host.workspaces.create({ name: "Shared project" });
  const machine = await host.executionHosts.create({
    name: "Agent workstation",
    platform: process.platform === "win32" ? "win32" : "posix",
  });
  await host.executionHosts.setGrant(machine.id, actor.id, true);
  await host.bindings.create(workspace.id, directory, { hostId: machine.id });
  const storage = memoryStorage();
  const options = { baseUrl, token, executionHostId: machine.id, autoSession: true };
  const runtime = new AgentTraceRuntime(options, storage, directory);
  const sessionKey = "host-binding";

  expect(await runtime.resolveDirectory()).toMatchObject({
    workspace: { id: workspace.id },
    binding: { hostId: machine.id },
  });
  const session = await toolCall<Session>(runtime, sessionKey, "context", { action: "session_start" });
  expect(session).toMatchObject({ workspaceId: workspace.id, hostId: machine.id, actorId: actor.id });
  const restarted = new AgentTraceRuntime(options, storage, directory);
  const recovered = await toolCall<Session>(restarted, sessionKey, "context", { action: "session_start" });
  expect(recovered.id).toBe(session.id);
});
