import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

let directory: string;
let app: Awaited<ReturnType<typeof createApp>>;
let api: AgentTraceClient;

async function start() {
  app = await createApp({ dataDir: directory, port: 0 });
  api = new AgentTraceClient(await app.listen({ host: "127.0.0.1", port: 0 }), readHostToken(directory));
}
beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "trace-automations-"));
  await start();
});
afterEach(async () => {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
});

async function setup() {
  const { id: workspaceId } = await api.createWorkspace({ name: "Operações" });
  const { id: boardId } = await api.createKanbanItem({ workspaceId, kind: "board" }, "Pipeline");
  const address = { workspaceId, boardId };
  const scope = { ...address, kind: "list" } as const;
  const todo = await api.createKanbanItem(scope, "Entrada");
  const doing = await api.createKanbanItem(scope, "Triagem");
  const cardScope = (listId: string) => ({ ...address, kind: "card", listId }) as const;
  const read = async (cardId: string) => (await api.cardDetails({ ...address, cardId })).card;
  return { address, scope, todo, doing, cardScope, read };
}

it("consumes committed events once across restarts and isolates generated actions from other rules", async () => {
  const { address, todo, doing, cardScope, read } = await setup();
  const older = await api.createKanbanItem(cardScope(todo.id), "Existente");
  const mover = await api.createAutomation(address, {
    title: "Triar novos",
    definition: {
      trigger: { type: "card_created" },
      conditions: [{ type: "list", listId: todo.id }],
      actions: [{ type: "move", listId: doing.id }],
    },
  });
  const complete = await api.createAutomation(address, {
    title: "Concluir quando voltar",
    definition: {
      trigger: { type: "card_moved", listId: todo.id },
      actions: [{ type: "complete", completed: true }],
    },
  });
  const archive = await api.createAutomation(address, {
    title: "Arquivar após conclusão manual",
    definition: {
      trigger: { type: "completion_changed", completed: true },
      actions: [{ type: "archive" }],
    },
  });
  const card = await api.createKanbanItem(cardScope(todo.id), "Nova tarefa");
  const ignored = await api.createKanbanItem(cardScope(doing.id), "Já em triagem");
  await app.close();
  await start();
  await expect.poll(() => read(card.id), { timeout: 3_000 }).toMatchObject({ parentId: doing.id, completed: false });
  expect(await read(older.id)).toMatchObject({ parentId: todo.id });
  expect(await read(ignored.id)).toMatchObject({ parentId: doing.id });
  await expect.poll(async () => (await api.automationRuns(address, { ruleId: mover.id })).items).toHaveLength(2);
  expect((await api.automationRuns(address, { ruleId: mover.id })).items.map(({ status }) => status).sort()).toEqual([
    "applied",
    "skipped",
  ]);
  expect((await api.automationRuns(address, { ruleId: complete.id })).items).toHaveLength(0);

  const current = await read(card.id);
  await api.moveKanbanItem(cardScope(doing.id), card.id, current.revision, null, todo.id);
  await expect.poll(() => read(card.id), { timeout: 3_000 }).toMatchObject({ completed: true, archivedAt: null });
  expect((await api.automationRuns(address, { ruleId: archive.id })).items).toHaveLength(0);
  await app.close();
  await start();
  expect((await api.automationRuns(address, { ruleId: complete.id })).items).toHaveLength(1);
  const newest = await api.automationRuns(address, { limit: 1 });
  expect(newest.items[0]?.ruleId).toBe(complete.id);
  expect((await api.automationRuns(address, { before: newest.nextCursor! })).items).toHaveLength(2);
});

it("evaluates dates and real field changes and rolls back when any rule action fails", async () => {
  const { address, scope, todo, doing, cardScope, read } = await setup();
  const flag = await api.createDefinition(address, {
    kind: "field",
    title: "Revisado",
    fieldType: "checkbox",
    options: [],
  });
  const label = await api.createDefinition(address, { kind: "label", title: "Vencido", color: "#554488" });
  const due = await api.createAutomation(address, {
    title: "Etiquetar vencidos",
    definition: {
      trigger: { type: "due" },
      actions: [{ type: "label", labelId: label.id, selected: true }],
    },
  });
  const changed = await api.createAutomation(address, {
    title: "Mover revisados",
    definition: {
      trigger: { type: "field_changed", fieldId: flag.id },
      conditions: [{ type: "field", fieldId: flag.id, value: true }],
      actions: [
        { type: "complete", completed: true },
        { type: "move", listId: doing.id },
      ],
    },
  });
  const dates = await api.createAutomation(address, {
    title: "Registrar nova data",
    definition: {
      trigger: { type: "dates_changed" },
      actions: [{ type: "label", labelId: label.id, selected: true }],
    },
  });
  await api.archiveKanbanItem(scope, doing.id, doing.revision, true);

  const card = await api.createKanbanItem(cardScope(todo.id), "Acompanhamento");
  const cardAddress = { ...address, cardId: card.id };
  const past = "2025-01-01";
  const scheduled = await api.changeCard(cardAddress, card.revision, {
    type: "dates.set",
    startDate: null,
    dueDate: past,
  });
  let updated = await api.changeCard(cardAddress, scheduled.revision, {
    type: "field.set",
    fieldId: flag.id,
    value: true,
  });
  updated = await api.changeCard(cardAddress, updated.revision, { type: "field.set", fieldId: flag.id, value: true });
  expect(updated.revision).toBeGreaterThan(scheduled.revision);
  await expect
    .poll(async () => (await api.automationRuns(address, { ruleId: changed.id })).items, { timeout: 3_000 })
    .toMatchObject([{ status: "failed", reason: "KANBAN_ITEM_ARCHIVED" }]);
  expect(await read(card.id)).toMatchObject({ completed: false, parentId: todo.id });
  await expect
    .poll(async () => (await api.automationRuns(address, { ruleId: due.id })).items, { timeout: 3_000 })
    .toMatchObject([{ status: "applied", source: `due:${past}` }]);
  expect((await api.automationRuns(address, { ruleId: dates.id })).items).toHaveLength(1);
  expect((await api.cardDetails(cardAddress)).labelIds).toEqual([label.id]);
  await expect(
    api.editAutomation(address, due.id, {
      definition: due.definition,
      enabled: due.enabled,
      revision: 50,
      title: "Desatualizado",
    }),
  ).rejects.toMatchObject({
    status: 409,
  });
  const archived = await api.archiveAutomation(address, due.id, due.revision, true);
  expect(archived.enabled).toBe(false);
  expect((await api.automations(address, { status: "archived" })).items[0]?.id).toBe(due.id);
  const restored = await api.archiveAutomation(address, due.id, archived.revision, false);
  expect(restored.enabled).toBe(false);
});
