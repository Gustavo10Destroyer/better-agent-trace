import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import { simulateAgents } from "../../../packages/test-support/src/simulator.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

let directory: string;
let app: Awaited<ReturnType<typeof createApp>>;
let baseUrl: string;
let token: string;
let host: AgentTraceClient;

async function start() {
  app = await createApp({ dataDir: directory, port: 0 });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
  token = readHostToken(directory);
  host = new AgentTraceClient(baseUrl, token);
}

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-knowledge-"));
  await start();
});
afterEach(async () => {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
});

function code(error: string) {
  return { response: { error: { code: error } } };
}

it("paginates agent activity across visible workspaces, including archived scopes and timestamp ties", async () => {
  const visible = await host.createWorkspace({ name: "Visible" });
  const archived = await host.createWorkspace({ name: "Archived" });
  const writer = await host.registerAgent({ name: "Reviewer" });
  const agent = new AgentTraceClient(baseUrl, writer.token);
  const reader = await host.createParticipant({
    type: "human",
    name: "Reader",
    memberships: [{ workspaceId: visible.id, role: "viewer" }],
  });
  const { token: readerToken } = await host.issueParticipantCredential(reader.id, reader.revision);
  const viewer = new AgentTraceClient(baseUrl, readerToken);

  vi.useFakeTimers({ toFake: ["Date"] });
  const [first, second, hidden] = await (async () => {
    try {
      const first = await agent.createTrace(visible.id, { kind: "decision", title: "First", body: "A." });
      const second = await agent.createTrace(visible.id, { kind: "decision", title: "Second", body: "B." });
      const hidden = await agent.createKanbanItem({ workspaceId: archived.id, kind: "board" }, "Private board");
      return [first, second, hidden];
    } finally {
      vi.useRealTimers();
    }
  })();
  await host.setWorkspaceArchived(archived.id, archived.revision, true);
  await host.createTrace(visible.id, { kind: "decision", title: "Host action", body: "Ignored." });

  const global = await host.agentHistory();
  expect(global.items.map(({ entityId }) => entityId).sort()).toEqual([first.id, second.id, hidden.id].sort());
  expect(new Set(global.items.map(({ occurredAt }) => occurredAt)).size).toBe(1);
  expect(global.items.filter(({ workspaceId }) => workspaceId === visible.id).map(({ entityId }) => entityId)).toEqual([
    second.id,
    first.id,
  ]);
  const paged = [];
  let cursor: string | undefined;
  do {
    const page = await host.agentHistory({ limit: 1, cursor });
    paged.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(paged).toEqual(global.items);

  const privatePage = await host.agentHistory({ workspaceId: archived.id });
  expect(privatePage.items).toMatchObject([
    { workspaceName: "Archived", entityName: "Private board", actor: { id: writer.actor.id } },
  ]);
  const limited = await viewer.agentHistory();
  expect(limited.items.map(({ entityId }) => entityId)).toEqual([second.id, first.id]);
  expect(limited.items[0]).toMatchObject({ workspaceName: "Visible", entityName: "Second", sessionId: null });
  expect((await viewer.workspaceEvent(visible.id, limited.items[0]!.eventId)).payload).toMatchObject({ revision: 1 });
  await expect(viewer.agentHistory({ workspaceId: archived.id })).rejects.toMatchObject({ status: 404 });
  await expect(viewer.agentHistory({ cursor: privatePage.items[0]!.eventId })).rejects.toMatchObject(
    code("INVALID_CURSOR"),
  );
  expect((await host.workspaces({ status: "all" })).items.map(({ id }) => id).sort()).toEqual(
    [visible.id, archived.id].sort(),
  );
  expect((await viewer.workspaces({ status: "all" })).items.map(({ id }) => id)).toEqual([visible.id]);
});

async function fixture() {
  const workspace = await host.createWorkspace({ name: "Contexto" });
  const other = await host.createWorkspace({ name: "Outro workspace" });
  const { id: workspaceId } = workspace;
  const board = await host.createKanbanItem({ workspaceId, kind: "board" }, "Projetos");
  const list = await host.createKanbanItem({ workspaceId, kind: "list", boardId: board.id }, "Entrada");
  const scope = { workspaceId, kind: "card", boardId: board.id, listId: list.id } as const;
  const card = await host.createKanbanItem(scope, "Conferir análises");
  const person = await host.registerAgent({ name: "Analista" });
  const agent = new AgentTraceClient(baseUrl, person.token);
  const session = await agent.startSession(workspaceId);
  return {
    workspaceId,
    other,
    card,
    scope,
    person,
    agent,
    session,
    address: { workspaceId, boardId: board.id, cardId: card.id },
  };
}

it("preserves original authorship, revisions, filters and references across restart", async () => {
  const { workspaceId, other, card, person, agent, session } = await fixture();
  const input = {
    kind: "discovery",
    title: "Análise inicial",
    body: "Há 30% de cobertura em revisão.",
    sessionId: session.id,
    references: [{ kind: "card", id: card.id }],
  } as const;
  const create = { ...input, references: [...input.references] };
  const idempotency = crypto.randomUUID();
  const trace = await agent.createTrace(workspaceId, create, idempotency);
  expect(await agent.createTrace(workspaceId, create, idempotency)).toEqual(trace);
  expect(trace.referenceViews[0]).toMatchObject({ kind: "card", title: "Conferir análises", boardTitle: "Projetos" });
  await expect(host.createTrace(workspaceId, create)).rejects.toMatchObject(code("SESSION_OWNER_REQUIRED"));
  await expect(agent.createTrace(other.id, create)).rejects.toMatchObject(code("SESSION_NOT_FOUND"));
  await expect(agent.createTrace(other.id, { ...create, sessionId: undefined })).rejects.toMatchObject(
    code("REFERENCE_NOT_FOUND"),
  );

  const outsider = await host.registerAgent({ name: "Outra pessoa" });
  const edit = {
    kind: "decision" as const,
    title: "Análise consolidada",
    body: "Cobertura revisada.",
    references: trace.references,
    revision: 1,
  };
  await expect(
    new AgentTraceClient(baseUrl, outsider.token).editTrace(workspaceId, trace.id, edit),
  ).rejects.toMatchObject(code("TRACE_AUTHOR_REQUIRED"));
  const edited = await host.editTrace(workspaceId, trace.id, edit);
  await expect(agent.editTrace(workspaceId, trace.id, edit)).rejects.toMatchObject(code("REVISION_CONFLICT"));
  expect(edited).toMatchObject({ actorId: person.actor.id, sessionId: session.id, revision: 2 });
  expect(
    await host.traces(workspaceId, {
      kind: "decision",
      actorId: person.actor.id,
      sessionId: session.id,
      search: "ANALISE",
    }),
  ).toMatchObject({ items: [{ id: trace.id }], nextCursor: null });
  expect((await host.traces(workspaceId, { search: "%" })).items).toEqual([]);
  expect((await host.traces(other.id)).items).toEqual([]);
  const archived = await agent.archiveTrace(workspaceId, trace.id, edited.revision, true);
  expect((await host.traces(workspaceId)).items).toEqual([]);
  expect((await host.traces(workspaceId, { status: "archived" })).items).toMatchObject([{ id: trace.id }]);
  await expect(agent.editTrace(workspaceId, trace.id, { ...edit, revision: archived.revision })).rejects.toMatchObject(
    code("TRACE_ARCHIVED"),
  );
  const restored = await agent.archiveTrace(workspaceId, trace.id, archived.revision, false);
  const second = await agent.createTrace(workspaceId, { kind: "conclusion", title: "Revisão", body: "Pronto." });
  const page = await host.traces(workspaceId, { limit: 1 });
  expect(page.items.map(({ id }) => id)).toEqual([second.id]);
  expect((await host.traces(workspaceId, { before: page.nextCursor!, limit: 1 })).items.map(({ id }) => id)).toEqual([
    trace.id,
  ]);

  await app.close();
  await start();
  expect(await host.trace(workspaceId, trace.id)).toEqual(restored);
  const firstHistory = await host.traceRevisions(workspaceId, trace.id);
  expect(firstHistory.items.map(({ revision }) => revision)).toEqual([4, 3, 2, 1]);
  expect(firstHistory.items[2]).toMatchObject({ editorName: "Host", body: edit.body });
  expect(firstHistory.items[3]).toMatchObject({ editorId: person.actor.id, body: input.body });
});

it("keeps checkpoints immutable and lets cards link only to scoped artifact versions", async () => {
  const { workspaceId, other, address, card, agent, session, person } = await fixture();
  expect(await host.latestCheckpoint(workspaceId)).toBeNull();
  const input = {
    namespace: "tool.notes",
    type: "report",
    externalId: "id://report/1?opaque=1",
    title: "Evidência",
    metadata: { count: 1 },
  };
  const artifact = await agent.createArtifact(workspaceId, input);
  const version2 = await agent.createArtifact(workspaceId, { ...input, metadataVersion: 2, metadata: { count: 2 } });
  const foreign = await host.createArtifact(other.id, input);
  expect(await host.artifact(workspaceId, version2.id)).toMatchObject({
    externalId: input.externalId,
    metadataVersion: 2,
  });
  await expect(host.createArtifact(workspaceId, input)).rejects.toMatchObject(code("ARTIFACT_EXISTS"));
  await expect(
    agent.changeCard(address, card.revision, { type: "artifact.set", artifactId: foreign.id, selected: true }),
  ).rejects.toMatchObject(code("REFERENCE_NOT_FOUND"));
  const linked = await agent.changeCard(address, card.revision, {
    type: "artifact.set",
    artifactId: artifact.id,
    selected: true,
  });
  const duplicated = await host.duplicateCard(address, linked.revision, "Cópia");
  expect((await host.cardDetails({ ...address, cardId: duplicated.id })).artifacts).toMatchObject([
    { id: artifact.id, title: "Evidência" },
  ]);
  const first = await agent.createCheckpoint(workspaceId, {
    objective: "Entregar revisão",
    currentStatus: "Em andamento",
    nextSteps: "Recuperar a evidência",
    blockers: "Revisão pendente",
    sessionId: session.id,
    references: [{ kind: "artifact", id: artifact.id }],
  });
  const latest = await host.createCheckpoint(workspaceId, { objective: "Checar atualização", currentStatus: "Pronto" });
  expect(await host.latestCheckpoint(workspaceId)).toEqual(latest);
  expect(await host.latestCheckpoint(workspaceId, { actorId: person.actor.id, sessionId: session.id })).toEqual(first);
  await expect(host.checkpoint(other.id, first.id)).rejects.toMatchObject(code("CHECKPOINT_NOT_FOUND"));
  expect(
    (await host.references(workspaceId, { kind: "artifact", search: "evidencia" })).items.map(({ id }) => id).sort(),
  ).toEqual([artifact.id, version2.id].sort());
  const patch = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/checkpoints/${first.id}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(patch.status).toBe(404);
  expect(await host.checkpoint(workspaceId, first.id)).toEqual(first);
});

it("simulates three agents using the public API, reconnects and recovers their committed work", async () => {
  const result = await simulateAgents(baseUrl, token);
  expect(result.agents).toHaveLength(3);
  expect(result.replayedEvents).toBeGreaterThanOrEqual(12);
  const snapshot = await host.kanbanSnapshot(result.workspaceId, result.boardId);
  const done = snapshot.lanes.find(({ list }) => list.title === "Concluído");
  expect(done?.cards.filter(({ completed }) => completed)).toHaveLength(3);
  expect((await host.checkpoints(result.workspaceId)).items).toHaveLength(3);
  expect((await host.traces(result.workspaceId)).items).toHaveLength(3);
  expect((await host.sessions(result.workspaceId, { state: "active" })).items).toEqual([]);
});
