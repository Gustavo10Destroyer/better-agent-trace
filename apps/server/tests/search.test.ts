import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

it("finds text and titles across the requested scope with stable pagination and archive filters", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "trace-search-"));
  const app = await createApp({ dataDir, port: 0 });
  try {
    const api = new AgentTraceClient(await app.listen({ host: "127.0.0.1", port: 0 }), readHostToken(dataDir));
    const { id: workspaceId } = await api.createWorkspace({ name: "Pesquisa" });
    const foreign = await api.createWorkspace({ name: "Pesquisa externa" });
    const board = await api.createKanbanItem({ workspaceId, kind: "board" }, "Pesquisa de produto");
    const lane = await api.createKanbanItem({ workspaceId, boardId: board.id, kind: "list" }, "Revisão");
    const card = await api.createKanbanItem(
      { workspaceId, boardId: board.id, listId: lane.id, kind: "card" },
      "Entrevistas",
    );
    const address = { workspaceId, boardId: board.id, cardId: card.id };
    await api.changeCard(address, card.revision, {
      type: "description.set",
      value: { format: "markdown", markdown: "## Avaliação da **hipótese**" },
    });
    const trace = await api.createTrace(workspaceId, {
      title: "Avaliação",
      kind: "discovery",
      body: "Resultado positivo.",
    });
    await api.createTrace(foreign.id, { title: "Avaliação externa", kind: "decision", body: "Outro workspace." });
    const first = await api.search({ q: "AVALIACAO", workspaceId, limit: 1 });
    expect(first.items[0]?.id).toBe(trace.id);
    expect(first.nextCursor).toBeTruthy();
    const next = await api.search({ q: "avaliacao", workspaceId, cursor: first.nextCursor! });
    expect(next.items).toMatchObject([
      { id: card.id, kind: "card", boardId: board.id, listId: lane.id, archived: false },
    ]);
    expect((await api.search({ q: "avaliacao", workspaceId, boardId: board.id })).items.map(({ id }) => id)).toEqual([
      card.id,
    ]);
    expect((await api.search({ q: "avaliacao" })).items).toHaveLength(3);
    expect((await api.search({ q: "avaliacao da hipotese", workspaceId })).items[0]?.id).toBe(card.id);
    expect((await api.search({ q: "%", workspaceId })).items).toEqual([]);
    await expect(api.search({ q: "revisao", boardId: board.id })).rejects.toMatchObject({ status: 400 });
    await api.archiveKanbanItem({ workspaceId, boardId: board.id, kind: "list" }, lane.id, lane.revision, true);
    expect((await api.search({ q: "avaliacao", kind: "card", status: "active" })).items).toEqual([]);
    expect(
      (await api.search({ q: "avaliacao", kind: "card", status: "archived", completion: "open" })).items[0]?.id,
    ).toBe(card.id);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
