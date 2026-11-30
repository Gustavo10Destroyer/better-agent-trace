import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import type { CreateWorkspace, KanbanScope } from "@agent-trace/contracts";
import { openDatabase } from "../src/infra/database.js";
import { Actors } from "../src/modules/actors.js";
import { eventsAfter } from "../src/modules/events.js";
import { Kanban } from "../src/modules/kanban.js";
import { Workspaces } from "../src/modules/workspaces.js";

function withKanban(
  run: (options: {
    store: ReturnType<typeof openDatabase>;
    kanban: Kanban;
    actorId: string;
    workspace: (input: CreateWorkspace) => ReturnType<Workspaces["create"]>;
  }) => void,
) {
  const dir = mkdtempSync(join(tmpdir(), "agent-trace-kanban-"));
  const store = openDatabase(dir);
  try {
    const actor = new Actors(store.db, store.hostToken).authenticateHost(store.hostToken);
    const workspaces = new Workspaces(store.db);
    run({
      store,
      kanban: new Kanban(store.db),
      actorId: actor.id,
      workspace: (input) => workspaces.create(actor.id, input),
    });
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

it("enforces scope and revisions and projects archived descendants correctly", () =>
  withKanban(({ store, kanban, actorId, workspace }) => {
    const { id: workspaceId } = workspace({ name: "A" });
    const root = { kind: "board", workspaceId } as const;
    const key = randomUUID();
    const board = kanban.create(actorId, root, "Tasks", key);
    expect(kanban.create(actorId, root, "Tasks", key)).toEqual(board);
    const lists = { kind: "list", workspaceId, boardId: board.id } as const;
    const todo = kanban.create(actorId, lists, "To do");
    const done = kanban.create(actorId, lists, "Done");
    const cards = { kind: "card", workspaceId, boardId: board.id, listId: todo.id } as const;
    const card = kanban.create(actorId, cards, "Task");
    const outside = workspace({ name: "B" });
    expect(() => kanban.get({ ...cards, workspaceId: outside.id }, card.id)).toThrow(
      expect.objectContaining({ status: 404 }),
    );

    expect(() => kanban.move(actorId, cards, card.id, card.revision, todo.id, done.id)).toThrow(
      expect.objectContaining({ code: "ORDER_CONFLICT" }),
    );
    const moved = kanban.move(actorId, cards, card.id, card.revision, null, done.id);
    expect(moved.parentId).toBe(done.id);
    expect(() => kanban.edit(actorId, cards, card.id, card.revision, "Stale title")).toThrow(
      expect.objectContaining({ status: 409 }),
    );
    const atDestination = { ...cards, listId: done.id };
    expect(() => kanban.edit(actorId, atDestination, card.id, card.revision, "Stale title")).toThrow(
      expect.objectContaining({ code: "REVISION_CONFLICT" }),
    );
    const completed = kanban.complete(actorId, atDestination, card.id, moved.revision, true);
    const archived = kanban.archive(actorId, lists, done.id, done.revision, true);
    expect(kanban.snapshot(workspaceId, board.id).lanes.map(({ list }) => list.id)).toEqual([todo.id]);
    expect(kanban.get(atDestination, card.id)).toEqual(completed);
    kanban.archive(actorId, lists, done.id, archived.revision, false);
    const restored = kanban.snapshot(workspaceId, board.id);
    expect(restored.lanes[1]?.cards).toEqual([completed]);
    const events = eventsAfter(store.db, workspaceId, 1, 100);
    expect(events.map((event) => event.sequence)).toEqual(
      Array.from({ length: restored.sequence - 1 }, (_, index) => index + 2),
    );
    expect(events.find((event) => event.type === "card.moved")).toMatchObject({
      actorId,
      entityId: card.id,
      payload: { boardId: board.id, fromParentId: todo.id, parentId: done.id, beforeId: null },
    });
  }));

it("applies the Kanban migration to an existing Phase 1 database", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-trace-migration-"));
  try {
    const initialMigration = readFileSync(new URL("../drizzle/0000_foundations.sql", import.meta.url), "utf8");
    const legacy = new Database(join(dir, "agent-trace.sqlite"));
    const id = randomUUID();
    const now = new Date().toISOString();
    try {
      legacy.exec(initialMigration);
      legacy.exec("CREATE TABLE __agent_trace_migrations (id integer PRIMARY KEY, hash text NOT NULL)");
      legacy
        .prepare("INSERT INTO __agent_trace_migrations VALUES (0, ?)")
        .run(createHash("sha256").update(initialMigration).digest("hex"));
      legacy
        .prepare("INSERT INTO workspaces (id, name, createdAt, updatedAt) VALUES (?, ?, ?, ?)")
        .run(id, "Existing workspace", now, now);
    } finally {
      legacy.close();
    }

    const store = openDatabase(dir);
    try {
      const actor = new Actors(store.db, store.hostToken).authenticateHost(store.hostToken);
      expect(new Workspaces(store.db).get(id)).toMatchObject({ name: "Existing workspace" });
      expect(new Kanban(store.db).create(actor.id, { workspaceId: id, kind: "board" }, "New board")).toMatchObject({
        workspaceId: id,
        title: "New board",
      });
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rebalances exhausted rank gaps and paginates the resulting stable order", () =>
  withKanban(({ kanban, actorId, workspace }) => {
    const root: KanbanScope = { workspaceId: workspace({ name: "Ordering" }).id, kind: "board" };
    let first = kanban.create(actorId, root, "Original");
    const expected = [first.id];
    for (let index = 0; index < 14; index++) {
      const created = kanban.create(actorId, root, `Board ${index}`);
      first = kanban.move(actorId, root, created.id, created.revision, first.id);
      expected.unshift(first.id);
    }
    const all = [];
    let cursor: string | undefined;
    do {
      const page = kanban.list(root, { limit: 4, cursor });
      all.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(all).toEqual(expected);
  }));
