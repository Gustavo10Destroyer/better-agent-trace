import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { AgentTraceClient } from "../../packages/client/src/index.js";

async function capture(page: Page, filename: string) {
  const directory = process.env.AGENT_TRACE_VISUAL_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: join(directory, filename), animations: "disabled" });
}

test("browse and inspect the full agent history or filter it by workspace", async ({ page, baseURL }) => {
  const token = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  const host = new AgentTraceClient(baseURL!, token);
  const active = await host.createWorkspace({ name: "Pesquisa de campo" });
  const archive = await host.createWorkspace({ name: "Planejamento anterior" });
  const empty = await host.createWorkspace({ name: "Oficina sem atividade" });
  const reader = await host.createParticipant({
    type: "human",
    name: "Leitora de histórico",
    memberships: [active, archive, empty].map(({ id }) => ({ workspaceId: id, role: "viewer" })),
  });
  const { token: readerToken } = await host.issueParticipantCredential(reader.id, reader.revision);
  const [reviewer, planner] = await Promise.all([
    host.registerAgent({ name: "Mira" }),
    host.registerAgent({ name: "Atlas" }),
  ]);
  const mira = new AgentTraceClient(baseURL!, reviewer.token);
  const atlas = new AgentTraceClient(baseURL!, planner.token);
  await mira.createTrace(active.id, { kind: "discovery", title: "Primeira entrevista", body: "Rascunho registrado." });
  for (let index = 1; index <= 25; index++) {
    await mira.createTrace(active.id, {
      kind: "decision",
      title: `Revisão de roteiro ${index}`,
      body: "Roteiro conferido.",
    });
  }
  await atlas.createKanbanItem({ workspaceId: archive.id, kind: "board" }, "Plano de entregas");
  await host.setWorkspaceArchived(archive.id, archive.revision, true);
  await host.createTrace(active.id, { kind: "conclusion", title: "Registro humano", body: "Conferência final." });

  await page.setViewportSize({ width: 1360, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByLabel("Credencial local").fill(readerToken);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Workspaces", exact: true })
    .getByRole("button", { name: active.name, exact: true })
    .click();
  await page.getByRole("navigation", { name: "Seções do workspace" }).getByRole("button", { name: "Agentes" }).click();
  const trigger = page.getByRole("button", { name: "Histórico de ações", exact: true });
  await trigger.press("Enter");
  const back = page.getByRole("button", { name: "Voltar para agentes" });
  await expect(back).toBeFocused();
  const workspace = page.getByRole("combobox", { name: "Workspace" });
  await expect(workspace).toHaveValue("");
  const feed = page.getByRole("list", { name: "Ações dos agentes" });
  await expect(feed.locator("summary")).toHaveCount(25);
  await expect(feed.getByText(/Plano de entregas/)).toBeVisible();
  await expect(feed.getByText(/Revisão de roteiro 25/)).toBeVisible();
  await expect(feed.getByText(/Registro humano/)).toHaveCount(0);
  await capture(page, "agent-history-desktop.png");

  await page.getByRole("button", { name: "Carregar ações anteriores" }).click();
  await expect(feed.getByText(/Primeira entrevista/)).toBeVisible();
  await workspace.selectOption(empty.id);
  await expect(
    page.getByRole("status").filter({ hasText: "Nenhuma ação de agente registrada neste escopo." }),
  ).toBeVisible();
  await capture(page, "agent-history-empty.png");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(workspace.locator(`option[value="${archive.id}"]`)).toHaveText("Planejamento anterior (arquivado)");
  await workspace.selectOption(archive.id);
  await expect(feed.locator("summary")).toHaveCount(1);
  const entry = feed.locator("summary").filter({ hasText: "Atlas criou um quadro" });
  await entry.press("Enter");
  await expect(feed.getByLabel("Dados da ação")).toContainText("Plano de entregas");
  await expect(feed.getByText("board.created", { exact: true })).toBeVisible();
  await capture(page, "agent-history-mobile.png");
  await entry.press("Enter");
  await expect(feed.getByLabel("Dados da ação")).toHaveCount(0);
  await workspace.selectOption("");
  await expect(feed.getByText(/Revisão de roteiro 25/)).toBeVisible();
  await back.press("Enter");
  await expect(trigger).toBeFocused();

  await page.setViewportSize({ width: 1360, height: 900 });
  await page.context().clearCookies();
  await page.reload();
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await page.getByRole("button", { name: "Participantes", exact: true }).click();
  await trigger.click();
  await expect(page.getByRole("heading", { name: "Histórico de ações dos agentes" })).toBeVisible();
  await expect(workspace).toHaveValue("");
  await workspace.selectOption(active.id);
  const added = await atlas.createTrace(active.id, {
    kind: "hypothesis",
    title: "Nota recebida na atualização",
    body: "A observar.",
  });
  await page.getByRole("button", { name: "Atualizar", exact: true }).click();
  await expect(feed.getByText(new RegExp(added.title))).toBeVisible();
});
