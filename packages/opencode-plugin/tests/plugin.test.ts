import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
import { AgentTrace } from "@agent-trace/sdk";
import { createApp } from "../../../apps/server/src/app.js";
import { readHostToken } from "../../../apps/server/src/infra/database.js";
import { executeTool } from "../src/execute.js";
import { AgentTraceRuntime } from "../src/runtime.js";
import type { RuntimeStorage } from "../src/runtime.js";
import { tools } from "../src/tools/index.js";
import { parsePluginOptions } from "../src/options.js";
import plugin from "../src/index.js";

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
  directory = mkdtempSync(join(tmpdir(), "agent-trace-plugin-"));
  app = await createApp({ dataDir: directory, port: 0 });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterEach(async () => {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
});

function memoryStorage(): RuntimeStorage & { keys(): Promise<string[]> } {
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

async function toolCall<T>(
  runtime: AgentTraceRuntime,
  openCodeSessionId: string,
  name: string,
  input: unknown,
): Promise<T> {
  const tool = tools.find((entry) => entry.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}.`);
  const signal = new AbortController().signal;
  const output = await executeTool(
    tool,
    input,
    { runtime, openCodeSessionId, signal, progress: async () => {} },
    runtime.options.baseUrl,
  );
  return JSON.parse(output.content) as T;
}

describe("plugin registration", () => {
  it("parses options with defaults and rejects bad namespaces", () => {
    const options = parsePluginOptions({ baseUrl: "http://127.0.0.1:4310", token: "at_agent_test" });
    expect(options.namespace).toBe("agent_trace");
    expect(options.autoSession).toBe(true);
    expect(() => parsePluginOptions({ namespace: "not a namespace" })).toThrow(/namespace/);
  });

  it("registers the eight Agent Trace tool groups in the configured namespace", async () => {
    const added: { name: string; input: unknown }[] = [];
    const namespaces: { name: string; description: string }[] = [];
    const context = {
      options: { baseUrl: "http://127.0.0.1:4310" },
      location: { directory },
      storage: memoryStorage(),
      tool: {
        async transform(callback: (editor: unknown) => void) {
          callback({
            namespace(namespace: { name: string; description: string }) {
              namespaces.push(namespace);
            },
            add(tool: { name: string; input: unknown }) {
              added.push(tool);
            },
          });
          return { dispose: async () => {} };
        },
      },
      event: {
        async *subscribe() {
          yield* [] as never[];
        },
      },
    } as unknown as Parameters<typeof plugin.setup>[0];

    const cleanup = await plugin.setup(context);
    expect(namespaces).toEqual([
      {
        name: "agent_trace",
        description: expect.stringContaining("Kanban"),
      },
    ]);
    expect(added.map((tool) => tool.name)).toEqual([
      "context",
      "workspace",
      "board",
      "list",
      "card",
      "knowledge",
      "template",
      "automation",
    ]);
    expect(added.every((tool) => tool.input !== undefined)).toBe(true);
    await cleanup?.();
  });
});

it("drives the full workspace through typed tools and an automatic session", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const registered = await host.actors.register({ name: "OpenCode plugin" });
  const storage = memoryStorage();
  const runtime = new AgentTraceRuntime(
    {
      baseUrl,
      token: registered.token,
      autoSession: true,
      namespace: "agent_trace",
    },
    storage,
    directory,
  );
  const openCodeSessionId = "ses_plugin_integration";

  const workspace = await toolCall<Workspace>(runtime, openCodeSessionId, "workspace", {
    action: "create",
    name: "Plugin workspace",
    description: "Created through the OpenCode plugin.",
  });
  await host.bindings.create(workspace.id, directory);

  const status = await toolCall<{
    actor: { id: string };
    workspace: { id: string; source: string };
    session: unknown;
  }>(runtime, openCodeSessionId, "context", { action: "status" });
  expect(status.actor.id).toBe(registered.actor.id);
  expect(status.workspace).toMatchObject({ id: workspace.id, source: "binding" });
  expect(status.session).toBeNull();

  const board = await toolCall<KanbanBoard>(runtime, openCodeSessionId, "board", {
    action: "create",
    title: "Plugin board",
  });
  const list = await toolCall<KanbanList>(runtime, openCodeSessionId, "list", {
    action: "create",
    boardId: board.id,
    title: "Backlog",
  });
  const card = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Plugin card",
  });

  expect(card).toMatchObject({ parentId: list.id, revision: 1 });
  const keys = await storage.keys();
  expect(keys).toHaveLength(1);
  const binding = (await storage.get(keys[0]!)) as { sessionId: string };

  const idempotencyKey = randomUUID();
  const first = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Idempotent card",
    idempotencyKey,
  });
  const second = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Idempotent card",
    idempotencyKey,
  });
  expect(second.id).toBe(first.id);

  const commented = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "comment_create",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: card.revision,
    body: "Plugin comment",
  });
  const checklisted = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "checklist_create",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: commented.revision,
    title: "Acceptance",
  });
  const details = await toolCall<{ checklists: { id: string }[] }>(runtime, openCodeSessionId, "card", {
    action: "details",
    boardId: board.id,
    cardId: card.id,
  });
  const checklist = details.checklists[0]!;
  const item = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "checklist_item_create",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: checklisted.revision,
    checklistId: checklist.id,
    title: "Reads back",
  });
  const label = await toolCall<{ id: string }>(runtime, openCodeSessionId, "board", {
    action: "catalog_create",
    boardId: board.id,
    definition: { kind: "label", title: "Ready", color: "#4f46e5" },
  });
  const labeled = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "label_set",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: item.revision,
    labelId: label.id,
    selected: true,
  });

  const source = join(directory, "note.txt");
  writeFileSync(source, "Plugin attachment\n");
  const uploaded = await toolCall<{ card: KanbanCard; attachment: CardAttachment }>(
    runtime,
    openCodeSessionId,
    "card",
    {
      action: "attachment_upload",
      boardId: board.id,
      cardId: card.id,
      revision: labeled.revision,
      path: source,
    },
  );
  expect(uploaded.attachment).toMatchObject({ name: "note.txt", size: 18, mime: "application/octet-stream" });
  const target = join(directory, "downloaded.txt");
  await toolCall(runtime, openCodeSessionId, "card", {
    action: "attachment_download",
    boardId: board.id,
    cardId: card.id,
    attachmentId: uploaded.attachment.id,
    path: target,
  });
  expect(readFileSync(target, "utf8")).toBe("Plugin attachment\n");

  const template = await toolCall<Template>(runtime, openCodeSessionId, "template", {
    action: "save",
    title: "Plugin template",
    revision: uploaded.card.revision,
    source: { kind: "card", boardId: board.id, cardId: card.id },
  });
  const fromTemplate = await toolCall<KanbanCard>(runtime, openCodeSessionId, "template", {
    action: "apply",
    templateId: template.id,
    title: "From template",
    revision: template.revision,
    destination: { boardId: board.id, listId: list.id },
  });
  expect(fromTemplate.title).toBe("From template");

  const trace = await toolCall<Trace>(runtime, openCodeSessionId, "knowledge", {
    action: "note",
    kind: "decision",
    title: "Plugin note",
    body: "Written through the OpenCode plugin.",
    references: [{ kind: "card", id: card.id }],
  });
  expect(trace.sessionId).toBe(binding.sessionId);
  expect(trace.referenceViews).toMatchObject([{ kind: "card", id: card.id }]);

  const checkpoint = await toolCall<Checkpoint>(runtime, openCodeSessionId, "knowledge", {
    action: "checkpoint_create",
    objective: "Verify the plugin",
    currentStatus: "Tools work",
    nextSteps: "Publish the plugin",
    blockers: "",
  });
  expect(checkpoint.sessionId).toBe(binding.sessionId);
  expect(
    await toolCall<Checkpoint | null>(runtime, openCodeSessionId, "knowledge", {
      action: "checkpoint_latest",
    }),
  ).toMatchObject({ id: checkpoint.id });

  const artifact = await toolCall<ArtifactRecord>(runtime, openCodeSessionId, "knowledge", {
    action: "artifact_create",
    namespace: "opencode",
    type: "report",
    externalId: "plugin-run",
    title: "Plugin report",
  });
  expect(artifact).toMatchObject({ namespace: "opencode", metadata: {} });
  expect(
    await toolCall<Page<unknown>>(runtime, openCodeSessionId, "knowledge", {
      action: "artifact_references",
      kind: "card",
    }),
  ).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ id: card.id })]) });

  const search = await toolCall<Page<{ id: string }>>(runtime, openCodeSessionId, "knowledge", {
    action: "search",
    q: "Plugin card",
  });
  expect(search.items).toMatchObject([{ id: card.id }]);

  const history = await toolCall<Page<EventSummary>>(runtime, openCodeSessionId, "knowledge", {
    action: "history_list",
    limit: 100,
  });
  expect(history.items).toContainEqual(
    expect.objectContaining({ type: "card.created", entityId: card.id, sessionId: binding.sessionId }),
  );

  const automation = await toolCall<Automation>(runtime, openCodeSessionId, "automation", {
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
    await toolCall<Page<Automation>>(runtime, openCodeSessionId, "automation", {
      action: "list",
      boardId: board.id,
    }),
  ).toMatchObject({ items: [expect.objectContaining({ id: automation.id })] });
  expect(
    await toolCall<Page<unknown>>(runtime, openCodeSessionId, "automation", {
      action: "runs",
      boardId: board.id,
    }),
  ).toMatchObject({ items: [] });

  const ended = await toolCall<Session>(runtime, openCodeSessionId, "context", { action: "session_end" });
  expect(ended.endedAt).not.toBeNull();
  expect(await toolCall(runtime, openCodeSessionId, "context", { action: "session_current" })).toBeNull();
});

it("covers card content, catalog, lists, templates, automations and history", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const workspace = await host.workspaces.create({ name: "Content" });
  await host.bindings.create(workspace.id, directory);
  const registered = await host.actors.register({ name: "Content agent" });
  const runtime = new AgentTraceRuntime(
    { baseUrl, token: registered.token, autoSession: true, namespace: "agent_trace" },
    memoryStorage(),
    directory,
  );
  const openCodeSessionId = "ses_plugin_content";
  const call = <T>(name: string, input: unknown) => toolCall<T>(runtime, openCodeSessionId, name, input);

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
    namespace: "opencode",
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
    await call<Page<{ id: string }>>("knowledge", { action: "artifact_list", namespace: "opencode" }),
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
    description: "Exercised by the plugin tests.",
  });
  expect(editedWorkspace.description).toBe("Exercised by the plugin tests.");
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
    { baseUrl, token: registered.token, autoSession: true, namespace: "agent_trace" },
    memoryStorage(),
    directory,
  );
  const openCodeSessionId = "ses_plugin_errors";

  const board = await toolCall<KanbanBoard>(runtime, openCodeSessionId, "board", {
    action: "create",
    title: "Errors",
  });
  const list = await toolCall<KanbanList>(runtime, openCodeSessionId, "list", {
    action: "create",
    boardId: board.id,
    title: "Backlog",
  });
  const card = await toolCall<KanbanCard>(runtime, openCodeSessionId, "card", {
    action: "create",
    boardId: board.id,
    listId: list.id,
    title: "Conflict",
  });
  await toolCall(runtime, openCodeSessionId, "card", {
    action: "edit",
    boardId: board.id,
    listId: list.id,
    cardId: card.id,
    revision: card.revision,
    title: "First edit",
  });

  await expect(
    toolCall(runtime, openCodeSessionId, "card", {
      action: "edit",
      boardId: board.id,
      listId: list.id,
      cardId: card.id,
      revision: card.revision,
      title: "Stale edit",
    }),
  ).rejects.toThrow(/latest revision|current revision|conflict/i);

  await expect(
    toolCall(runtime, openCodeSessionId, "card", {
      action: "details",
      boardId: board.id,
      cardId: randomUUID(),
    }),
  ).rejects.toMatchObject({ metadata: { status: 404 } });
  await expect(
    toolCall(runtime, openCodeSessionId, "card", {
      action: "details",
      boardId: board.id,
      cardId: randomUUID(),
    }),
  ).rejects.toThrow(/resource id.*workspace scope.*archived/i);
});
