import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { AgentTraceClient } from "../../packages/client/src/index.js";

async function connect(page: Page, token: string) {
  await page.goto("/");
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
}

test("manages people and agents, authorizes a human and displays authenticated agent presence", async ({
  browser,
  page,
  baseURL,
}) => {
  const hostToken = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  const host = new AgentTraceClient(baseURL!, hostToken);
  const workspace = await host.createWorkspace({ name: "Estúdio de colaboração" });
  const reviewerName = "Agente de revisão";
  const reviewerIdentifier = "revisao";
  const reviewerIntegration = "OpenCode";
  await host.createWorkspace({ name: "Área reservada" });
  await host.registerAgent({ name: reviewerName });
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 950 });
  await connect(page, hostToken);
  await page.getByRole("button", { name: workspace.name, exact: true }).click();
  await page.getByRole("button", { name: "Participantes", exact: true }).click();
  const participants = page.getByRole("region", { name: "Participantes", exact: true });
  const row = (text: string) =>
    participants.getByRole("listitem").filter({ has: page.getByText(text, { exact: true }) });
  const actions = (participant: Locator, name: string) =>
    participant.getByRole("button", { name: `Ações de ${name}`, exact: true });

  async function grantAccess(role: "Leitura" | "Edição") {
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: "Workspace para associar" }).selectOption(workspace.id);
    await dialog.getByRole("button", { name: "Associar", exact: true }).click();
    await dialog.getByRole("combobox", { name: `Permissão em ${workspace.name}` }).selectOption({ label: role });
  }

  async function issue(name: string, participant = row(name)) {
    await actions(participant, name).click();
    await page.getByRole("menuitem", { name: "Gerar credencial", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Credencial gerada" });
    const field = dialog.getByRole("textbox", { name: "Credencial", exact: true });
    await expect(field).toBeVisible();
    const token = await field.inputValue();
    await dialog.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(participant.getByText(/Credencial emitida/)).toBeVisible();
    return token;
  }

  await participants.getByRole("button", { name: "Humanos", exact: true }).click();
  await participants.getByRole("button", { name: "Novo usuário" }).click();
  await page.getByRole("dialog").getByLabel("Nome", { exact: true }).fill("Ana Martins");
  await page.getByLabel("Identificação", { exact: true }).fill("ana");
  await grantAccess("Leitura");
  await page.getByRole("button", { name: "Salvar participante" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const humanToken = await issue("Ana Martins");
  const reader = await browser.newPage({ baseURL: baseURL! });
  try {
    await connect(reader, humanToken);
    await expect(reader.getByRole("heading", { name: workspace.name })).toBeVisible();
    await expect(reader.getByRole("button", { name: "Área reservada", exact: true })).toHaveCount(0);
    await expect(reader.getByRole("button", { name: "Participantes", exact: true })).toHaveCount(0);
    await expect(reader.getByRole("button", { name: "Novo quadro" })).toHaveCount(0);
  } finally {
    await reader.close();
  }

  await participants.getByRole("button", { name: "Agentes", exact: true }).click();
  await participants.getByRole("button", { name: "Novo agente" }).click();
  await page.getByRole("dialog").getByLabel("Nome", { exact: true }).fill(reviewerName);
  await page.getByLabel("Identificação", { exact: true }).fill(reviewerIdentifier);
  await page.getByLabel("Integração").fill(reviewerIntegration);
  await page.getByLabel("Descrição", { exact: true }).fill("Revisa alterações no estúdio.");
  await page.getByLabel("Responsável").selectOption({ label: "Ana Martins" });
  await grantAccess("Edição");
  const visual = process.env.AGENT_TRACE_PARTICIPANTS_VISUAL_DIR;
  if (visual) {
    mkdirSync(visual, { recursive: true });
    await page.screenshot({ path: join(visual, "28-cadastro-participante.png"), animations: "disabled" });
  }
  await page.getByRole("button", { name: "Salvar participante" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect
    .poll(() => participants.getByRole("button", { name: `Ações de ${reviewerName}`, exact: true }).count())
    .toBeGreaterThan(1);
  const reviewer = row(`${reviewerIdentifier} · ${reviewerIntegration}`);
  const reviewerActions = actions(reviewer, reviewerName);
  const agentToken = await issue(reviewerName, reviewer);
  const agent = new AgentTraceClient(baseURL!, agentToken);
  const { sequence } = await agent.workspaceCursor(workspace.id);
  const stop = agent.watchWorkspace(workspace.id, {
    after: sequence,
    onEvents: () => {},
    onReset: async () => (await agent.workspaceCursor(workspace.id)).sequence,
  });
  try {
    await agent.startSession(workspace.id);
    await expect(reviewer.getByText("Conectado", { exact: true })).toBeVisible();
    await expect(reviewer.getByText(/Última conexão · Sem registro/)).toHaveCount(0);
    await expect(reviewer.getByText(/Última atividade · Sem registro/)).toHaveCount(0);
    if (visual) {
      for (const name of [
        "Arquitetura",
        "Acessibilidade",
        "Dados",
        "Documentação",
        "Entrega",
        "Frontend",
        "Integração",
        "Pesquisa",
      ]) {
        await host.createParticipant({
          type: "agent",
          name: `Agente de ${name.toLowerCase()}`,
          integration: "Codex",
          memberships: [{ workspaceId: workspace.id, role: "viewer" }],
        });
      }
      await expect(row("Agente de documentação")).toBeVisible();
      await page.mouse.move(15, 18);
      await page.screenshot({ path: join(visual, "30-participantes-desktop.png"), animations: "disabled" });
    }
    await page.getByRole("button", { name: "Alterar tema" }).click();
    await page.getByRole("menuitemradio", { name: "Escuro", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(reviewer.getByText("Conectado", { exact: true })).toBeVisible();
    if (visual) {
      await reviewer.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(visual, "29-participantes-mobile-escuro.png"), animations: "disabled" });
    }

    await reviewerActions.click();
    await page.getByRole("menuitem", { name: "Revogar credencial" }).click();
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(reviewer.getByText("Desconectado", { exact: true })).toBeVisible();
    await reviewerActions.click();
    await page.getByRole("menuitem", { name: "Desativar participante" }).click();
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(reviewer.getByText("Desativado", { exact: true })).toBeVisible();
    await reviewerActions.click();
    await page.getByRole("menuitem", { name: "Reativar participante" }).click();
    await expect(reviewer.getByText("Desconectado", { exact: true })).toBeVisible();
  } finally {
    stop();
  }
});
