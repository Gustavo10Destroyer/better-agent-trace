import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AgentTrace, PermissionDeniedError } from "../../../packages/sdk/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

let directory: string;
let app: Awaited<ReturnType<typeof createApp>>;
let baseUrl: string;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-sdk-"));
  app = await createApp({ dataDir: directory, port: 0 });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterEach(async () => {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
});

it("drives the whole workspace hierarchy through typed scopes", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  expect(host.actor?.type).toBe("human");
  expect(host.permissions).toMatchObject({ purge: true, moderate: true, rotateCredential: false });

  const registered = await host.actors.register({ name: "Scoped builder" });
  const agent = await AgentTrace.connect({ baseUrl, token: registered.token });
  expect(agent.actor).toEqual(registered.actor);
  expect(agent.permissions).toEqual({
    manage: true,
    purge: false,
    moderate: false,
    rotateCredential: true,
  });
  await expect(agent.require("purge")).rejects.toBeInstanceOf(PermissionDeniedError);

  const workspace = await agent.workspaces.create({ name: "SDK workspace" });
  const scoped = agent.workspace(workspace.id);
  const session = await scoped.sessions.start();
  expect(session.actorId).toBe(registered.actor.id);
  const sessionScope = scoped.session(session.id);

  const boardItem = await sessionScope.boards.create("SDK board");
  const board = sessionScope.board(boardItem.id);
  const listItem = await board.lists.create("Backlog");
  const list = board.list(listItem.id);
  const created = await list.cards.create("Wire the SDK");
  const card = list.card(created.id);

  const edited = await card.setDescription(1, { format: "markdown", markdown: "## Contract\n\nTyped." });
  expect(edited.revision).toBe(2);
  const completed = await card.complete(edited.revision, true);
  const commented = await card.createComment(completed.revision, "Ready for review");
  const checklisted = await card.createChecklist(commented.revision, "Acceptance");
  const details = await card.details();
  expect(details.description?.markdown).toContain("Typed.");
  const checklist = details.checklists[0]!;
  const item = await card.createChecklistItem(checklisted.revision, checklist.id, "Reads back");
  expect(item.revision).toBe(checklisted.revision + 1);

  const label = await board.catalog.create({ kind: "label", title: "Ready", color: "#4f46e5" });
  const current = await card.get();
  if (current.kind !== "card") throw new Error("Expected a card.");
  const labeled = await card.setLabel(current.revision, label.id, true);
  const refreshed = await card.details();
  expect(refreshed.labelIds).toEqual([label.id]);
  expect((await card.checklists()).items[0]?.progress).toEqual({ completed: 0, total: 1 });

  const snapshot = await board.snapshot();
  expect(snapshot.lanes.flatMap((lane) => lane.cards).map((entry) => entry.id)).toContain(created.id);

  const trace = await sessionScope.timeline.note("decision", "SDK covers reads", "Scoped reads and writes work.");
  const checkpoint = await sessionScope.checkpoints.create({
    objective: "Ship the SDK",
    currentStatus: "Scopes work",
  });
  const artifact = await sessionScope.artifacts.create({
    namespace: "sdk",
    type: "report",
    externalId: "run-1",
    title: "SDK report",
  });

  expect((await scoped.timeline.list({ search: "Scoped reads" })).items).toMatchObject([{ id: trace.id }]);
  expect(await scoped.checkpoints.latest()).toMatchObject({ id: checkpoint.id, actorId: registered.actor.id });
  expect(await scoped.artifacts.get(artifact.id)).toMatchObject({ id: artifact.id, metadata: {} });
  expect((await scoped.history.cursor()).sequence).toBeGreaterThan(0);
  expect((await scoped.history.list()).items.length).toBeGreaterThan(0);
  expect((await scoped.search.run({ q: "Wire the SDK" })).items).toMatchObject([{ id: created.id }]);
  const comments = await card.comments();
  const comment = comments.items[0]!;
  expect(await card.comment(comment.id)).toMatchObject({ id: comment.id, body: "Ready for review" });
  expect(labeled.revision).toBeGreaterThan(0);

  const secondBoard = await sessionScope.boards.create("Second board");
  const boardIds: string[] = [];
  for await (const entry of sessionScope.boards.iterate({ limit: 1 })) boardIds.push(entry.id);
  expect(boardIds).toEqual(expect.arrayContaining([boardItem.id, secondBoard.id]));
  const snapshotAgain = await sessionScope.kanban();
  expect(snapshotAgain.sequence).toBeGreaterThanOrEqual(snapshot.sequence);
});

it("streams workspace events through an async iterator", async () => {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const workspace = await host.workspaces.create({ name: "Stream" });
  const cursor = await host.workspace(workspace.id).history.cursor();
  const controller = new AbortController();
  const events = host.workspace(workspace.id).watch({ after: cursor.sequence, signal: controller.signal });
  const pending = events.next();
  const board = await host.workspace(workspace.id).boards.create("Watched");

  const first = await pending;
  expect(first.done).toBe(false);
  const frame = first.value;
  expect(frame?.type).toBe("event");
  if (frame?.type === "event") {
    expect(frame.event.type).toBe("board.created");
    expect(frame.event.entityId).toBe(board.id);
  }

  controller.abort();
  await expect(events.next()).resolves.toMatchObject({ done: true });
});
