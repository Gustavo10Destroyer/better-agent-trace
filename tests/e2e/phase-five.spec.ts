import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { AgentTraceClient } from "../../packages/client/src/index.js";

function host(baseURL: string) {
  const token = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  return { token, api: new AgentTraceClient(baseURL, token) };
}

async function setup(page: Page, baseURL: string, name: string) {
  const { token, api } = host(baseURL);
  const { id: workspaceId } = await api.createWorkspace({ name });
  const { id: boardId } = await api.createKanbanItem({ workspaceId, kind: "board" }, "Entrega");
  const address = { workspaceId, boardId };
  const lanes = { ...address, kind: "list" } as const;
  const start = await api.createKanbanItem(lanes, "Entrada");
  const end = await api.createKanbanItem(lanes, "Revisão");
  const scope = { ...address, kind: "card", listId: start.id } as const;
  await page.setViewportSize({ width: 1440, height: 930 });
  await page.goto("/");
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Workspaces", exact: true })
    .getByRole("button", { name, exact: true })
    .click();
  await expect(page.getByRole("status").filter({ hasText: "Sincronizado" })).toBeVisible();
  return { api, address, scope, end };
}

async function capture(page: Page, file: string) {
  const dir = process.env.AGENT_TRACE_PHASE5_VISUAL_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: join(dir, file), animations: "disabled" });
}

test("saves and uses templates, duplicates lists and boards, and moves selected cards together", async ({
  page,
  baseURL,
}) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const { api, scope, end } = await setup(page, baseURL!, "Entrega da equipe");
  await api.createKanbanItem(scope, "Mapa de revisão");
  await api.createKanbanItem(scope, "Reunir evidências");
  const title = page.getByRole("button", { name: "Mapa de revisão", exact: true });
  await title.hover();
  await page.getByRole("button", { name: "Ações do cartão Mapa de revisão" }).click();
  await page.getByRole("menuitem", { name: "Salvar como template" }).click();
  const saving = page.getByRole("dialog", { name: "Salvar como template" });
  await saving.getByRole("textbox", { name: "Nome do template" }).fill("Roteiro de revisão");
  await saving.getByRole("button", { name: "Salvar template" }).click();
  await expect(saving).toBeHidden();

  await page.getByRole("button", { name: "Templates", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Templates" });
  await library.getByRole("button", { name: /Roteiro de revisão Cartão/ }).click();
  await library.getByRole("textbox", { name: "Título do novo cartão" }).fill("Nova rodada");
  await library.getByRole("combobox", { name: "Lista de destino" }).selectOption(end.id);
  await capture(page, "18-templates-escuro.png");
  await library.getByRole("button", { name: "Criar cartão", exact: true }).click();
  const review = page.getByRole("region", { name: "Revisão", exact: true });
  await expect(review.getByRole("button", { name: "Nova rodada", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Selecionar cartões", exact: true }).click();
  await page.getByRole("checkbox", { name: "Selecionar cartão Mapa de revisão" }).check({ timeout: 5_000 });
  await page.getByRole("checkbox", { name: "Selecionar cartão Reunir evidências" }).check({ timeout: 5_000 });
  await page.getByRole("button", { name: "Editar seleção", exact: true }).click();
  const bulk = page.getByRole("dialog", { name: "Editar seleção" });
  await bulk.getByRole("combobox", { name: "Lista de destino" }).selectOption(end.id);
  await expect(bulk.getByRole("button", { name: "Aplicar a 2 cartões" })).toBeVisible();
  await capture(page, "19-acoes-em-lote.png");
  await bulk.getByRole("button", { name: "Aplicar a 2 cartões" }).click();
  await expect(review.getByRole("button", { name: "Mapa de revisão", exact: true })).toBeVisible();
  await expect(review.getByRole("button", { name: "Reunir evidências", exact: true })).toBeVisible();

  await review.getByRole("button", { name: "Ações da lista Revisão", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplicar lista" }).click();
  await expect(page.getByRole("region", { name: "Revisão (cópia)", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ações do quadro", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplicar quadro" }).click();
  await expect(page.getByRole("heading", { name: "Entrega (cópia)", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Revisão (cópia)", exact: true })).toBeVisible();
});

test("searches local and other workspaces and follows results from the keyboard", async ({ page, baseURL }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const { api, address, scope } = await setup(page, baseURL!, "Conteúdo de pesquisa");
  const card = await api.createKanbanItem(scope, "Rascunho principal");
  await api.changeCard({ ...address, cardId: card.id }, card.revision, {
    type: "description.set",
    value: { format: "markdown", markdown: "A síntese das entrevistas está pronta." },
  });
  const other = await api.createWorkspace({ name: "Dados de campo" });
  await api.createTrace(other.id, {
    kind: "decision",
    title: "Síntese das entrevistas",
    body: "Levar a proposta à reunião.",
  });
  await page.getByRole("heading", { name: "Entrega", exact: true }).focus();
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox", { name: "Buscar cartões" })).toBeFocused();
  await page.getByRole("heading", { name: "Entrega", exact: true }).focus();
  await page.keyboard.press("n");
  await expect(page.getByRole("textbox", { name: "Título do cartão" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Busca global" });
  const input = search.getByRole("searchbox", { name: "Buscar em todo o Agent Trace" });
  await expect(input).toBeFocused();
  await input.fill("sintese das entrevistas");
  const local = search.getByRole("button", { name: /Rascunho principal/ });
  await expect(local).toBeVisible();
  await expect(search.getByRole("button", { name: /Dados de campo/ })).toHaveCount(0);
  await input.press("ArrowDown");
  await expect(local).toBeFocused();
  await input.fill("sintese das entrevistas");
  await search.getByRole("combobox", { name: "Workspace", exact: true }).selectOption("");
  const remote = search.getByRole("button", { name: /Síntese das entrevistas.*Dados de campo/ });
  await expect(remote).toBeVisible();
  await capture(page, "20-busca-global.png");
  await input.focus();
  await input.press("Enter");
  await expect(page.getByRole("heading", { name: "Dados de campo", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Síntese das entrevistas", exact: true })).toBeVisible();
});

test("configures an automation, exposes the durable execution and pauses it", async ({ page, baseURL }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const { api, address, scope, end } = await setup(page, baseURL!, "Triagem automática");
  const trigger = page.getByRole("button", { name: "Automações do quadro", exact: true });
  await trigger.click();
  const panel = page.getByRole("dialog", { name: "Automações do quadro" });
  await panel.getByRole("button", { name: "Nova regra", exact: true }).click();
  await panel.getByRole("textbox", { name: "Nome da regra" }).fill("Encaminhar para revisão");
  await panel.getByRole("button", { name: "Adicionar condição" }).click();
  await panel.getByRole("combobox", { name: "Condição 1" }).selectOption("list");
  await panel.getByRole("combobox", { name: "Lista", exact: true }).selectOption(scope.listId);
  await panel.getByRole("combobox", { name: "Ação 1" }).selectOption("move");
  await panel.getByRole("combobox", { name: "Lista de destino", exact: true }).selectOption(end.id);
  await capture(page, "21-editor-automacao.png");
  await panel.getByRole("button", { name: "Salvar regra" }).click();
  await expect(panel.getByRole("button", { name: /Encaminhar para revisão.*Ativa/ })).toBeVisible();

  const card = await api.createKanbanItem(scope, "Solicitação nova");
  await panel.getByRole("button", { name: "Execuções", exact: true }).click();
  await expect(panel.getByText("Aplicada", { exact: true })).toBeVisible({ timeout: 8_000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(panel.getByRole("button", { name: "Solicitação nova", exact: true })).toBeInViewport();
  await capture(page, "22-execucoes-mobile-escuro.png");
  await panel.getByRole("button", { name: "Solicitação nova", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "Solicitação nova" });
  await expect(detail).toBeVisible();
  expect((await api.cardDetails({ ...address, cardId: card.id })).card.parentId).toBe(end.id);
  await detail.getByRole("button", { name: "Fechar cartão" }).click();
  await page.setViewportSize({ width: 1440, height: 930 });
  await trigger.click();
  await panel.getByRole("button", { name: "Ações da regra Encaminhar para revisão" }).click();
  await page.getByRole("menuitem", { name: "Pausar regra" }).click();
  await expect(panel.getByRole("button", { name: /Encaminhar para revisão.*Pausada/ })).toBeVisible();
  expect((await api.automations(address)).items[0]?.enabled).toBe(false);
});
