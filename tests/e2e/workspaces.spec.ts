import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test("connects the host and manages a workspace, bindings, and sessions", async ({ page }) => {
  const dataDir = process.env.AGENT_TRACE_E2E_DATA_DIR!;
  const token = readFileSync(join(dataDir, "host-token"), "utf8").trim();
  const projectDir = join(dataDir, "project");
  mkdirSync(projectDir, { recursive: true });
  const realDir = realpathSync.native(projectDir);
  const canonicalDir = process.platform === "win32" ? realDir.toLowerCase() : realDir;

  await page.goto("/");
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Criar workspace", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Criar workspace", exact: true }).click();
  await page.getByLabel("Nome do workspace").fill("Atlas");
  await page.getByLabel("Descrição").fill("Sessões e diretórios do projeto");
  await page.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await page.getByRole("button", { name: "Configurações do workspace" }).click();

  const bindings = page.getByRole("region", { name: "Diretórios vinculados" });
  await bindings.getByLabel("Caminho absoluto").fill(projectDir);
  await bindings.getByRole("button", { name: "Vincular diretório" }).click();
  await expect(bindings.getByText(canonicalDir, { exact: true })).toBeVisible();

  await bindings.getByRole("button", { name: `Arquivar vínculo ${canonicalDir}` }).click();
  await expect(bindings.getByText("Arquivado", { exact: true })).toBeVisible();
  await bindings.getByRole("button", { name: `Restaurar vínculo ${canonicalDir}` }).click();
  await expect(bindings.getByText("Arquivado", { exact: true })).toHaveCount(0);

  const sessions = page.getByRole("region", { name: "Sessões de trabalho" });
  await sessions.getByRole("button", { name: "Iniciar sessão" }).click();
  await expect(sessions.getByText(/Em andamento/)).toBeVisible();
  await sessions.getByRole("button", { name: "Encerrar sessão" }).click();
  await expect(sessions.getByText(/Encerrada/)).toBeVisible();

  await page.getByRole("button", { name: "Criar workspace", exact: true }).click();
  await page.getByLabel("Nome do workspace").fill("Outro projeto");
  await page.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Outro projeto" })).toBeVisible();

  await page.getByText("Localizar por diretório", { exact: true }).click();
  await page.getByLabel("Diretório de trabalho").fill(join(projectDir, "src"));
  await page.getByRole("button", { name: "Localizar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Atlas" })).toBeVisible();
  await page.getByRole("button", { name: "Configurações do workspace" }).click();

  await page.getByRole("button", { name: "Arquivar workspace" }).click();
  await expect(page.getByRole("button", { name: "Arquivados", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await page.getByRole("button", { name: "Configurações do workspace" }).click();
  await expect(page.getByRole("button", { name: "Restaurar workspace" })).toBeVisible();
  await page.getByRole("button", { name: "Restaurar workspace" }).click();
  await expect(page.getByRole("button", { name: "Ativos", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(bindings.getByText(canonicalDir, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Desconectar" }).click();
  await expect(page.getByLabel("Credencial local")).toBeVisible();
});
