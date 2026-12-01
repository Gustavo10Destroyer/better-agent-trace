import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

it("applies a whole board selection with ordered moves and rolls back rejected batches", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "trace-bulk-"));
  const app = await createApp({ dataDir, port: 0 });
  try {
    const api = new AgentTraceClient(await app.listen({ host: "127.0.0.1", port: 0 }), readHostToken(dataDir));
    const { id: workspaceId } = await api.createWorkspace({ name: "Lote" });
    const scope = { workspaceId, kind: "board" } as const;
    const board = await api.createKanbanItem(scope, "Projeto");
    const other = await api.createKanbanItem(scope, "Outro projeto");
    const address = { workspaceId, boardId: board.id };
    const lists = { ...address, kind: "list" } as const;
    const todo = await api.createKanbanItem(lists, "Pendente");
    const done = await api.createKanbanItem(lists, "Pronto");
    const invalid = await api.createKanbanItem({ ...lists, boardId: other.id }, "Fora do quadro");
    const slot = { ...address, kind: "card", listId: todo.id } as const;
    const a = await api.createKanbanItem(slot, "Primeiro");
    const b = await api.createKanbanItem(slot, "Segundo");
    const cards = [
      { id: a.id, revision: a.revision },
      { id: b.id, revision: b.revision },
    ];
    const before = await api.workspaceCursor(workspaceId);

    await expect(
      api.bulkCards(address, {
        action: { type: "complete", completed: true },
        cards: [cards[0]!, { ...cards[1]!, revision: 50 }],
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(api.bulkCards(address, { action: { type: "move", listId: invalid.id }, cards })).rejects.toMatchObject(
      { status: 404 },
    );
    await expect(
      api.bulkCards(address, { action: { type: "archive" }, cards: [cards[0]!, cards[0]!] }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await api.workspaceCursor(workspaceId)).toEqual(before);
    expect((await api.kanbanSnapshot(workspaceId, board.id)).lanes[0]?.cards.map(({ revision }) => revision)).toEqual([
      1, 1,
    ]);

    const input = { action: { type: "move", listId: done.id }, cards: cards.toReversed() } as const;
    const key = crypto.randomUUID();
    const moved = await api.bulkCards(address, input, key);
    expect(await api.bulkCards(address, input, key)).toEqual(moved);
    expect(await api.workspaceCursor(workspaceId)).toEqual({ sequence: before.sequence + 3 });
    expect((await api.kanbanSnapshot(workspaceId, board.id)).lanes[1]?.cards.map(({ id }) => id)).toEqual([b.id, a.id]);

    const label = await api.createDefinition(address, { kind: "label", title: "Verificado", color: "#765499" });
    const updated = await api.bulkCards(address, {
      action: { type: "label", labelId: label.id, selected: true },
      cards: moved.cards.map(({ id, revision }) => ({ id, revision })),
    });
    for (const card of updated.cards)
      expect((await api.cardDetails({ ...address, cardId: card.id })).labelIds).toEqual([label.id]);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
