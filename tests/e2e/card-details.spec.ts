import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

async function openCard(page: Page, workspaceName: string, cardTitle: string) {
  const token = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  async function create(path: string, body: object): Promise<{ id: string }> {
    const res = await page.request.post(`/api/v1${path}`, {
      data: body,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(201);
    return res.json();
  }
  const workspace = await create("/workspaces", { name: workspaceName });
  const workspacePath = `/workspaces/${workspace.id}`;
  const board = await create(`${workspacePath}/boards`, { title: "Card details" });
  const boardPath = `${workspacePath}/boards/${board.id}`;
  const list = await create(`${boardPath}/lists`, { title: "Ready" });
  const collection = `${boardPath}/lists/${list.id}/cards`;
  const card = await create(collection, { title: cardTitle });
  await create(collection, { title: "Destination card" });

  await page.goto("/");
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await page.getByRole("navigation", { name: "Workspaces" }).getByRole("button", { name: workspaceName }).click();
  const cardButton = page.getByRole("button", { name: cardTitle, exact: true });
  const dialog = page.getByRole("dialog");
  async function reopen() {
    await cardButton.click();
    await dialog.getByRole("button", { name: "Abrir detalhes do cartão" }).click();
    await expect(dialog.getByRole("heading", { name: "Descrição", exact: true })).toBeVisible();
  }
  await reopen();
  return { cardButton, dialog, reopen, details: `/api/v1${boardPath}/cards/${card.id}/details`, token };
}

function section(dialog: Locator, title: string) {
  return dialog.locator("details.card-detail-section").filter({ hasText: title });
}

async function openSection(dialog: Locator, title: string) {
  const panel = section(dialog, title);
  await panel.locator("summary").click();
  return panel;
}

test("edits the Markdown document and manages related card details", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { dialog, details, token, reopen } = await openCard(page, "Card metadata flow", "Primary card");
  const markdown = ["# Milestone", "", "**Status** ready", "", "~~~python", "ready = True", "~~~"].join("\n");

  await dialog.getByRole("button", { name: "Markdown", exact: true }).click();
  await dialog.getByLabel("Descrição em Markdown").fill(markdown);
  await dialog.getByRole("button", { name: "Texto rico" }).click();
  await expect(dialog.getByRole("textbox", { name: "Descrição rica" })).toContainText("Milestone");
  await dialog.getByRole("button", { name: "Destacar código" }).click();
  await expect(dialog.locator(".card-highlight code span[style]").first()).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole("button", { name: "Copiar código" }).click();
  await expect(dialog.getByRole("button", { name: "Copiado" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("ready = True");

  await dialog.getByRole("button", { name: "Salvar descrição" }).click();
  await expect
    .poll(async () => {
      const response = await page.request.get(details, { headers: { Authorization: `Bearer ${token}` } });
      return (await response.json()).description?.markdown ?? "";
    })
    .toContain("ready = True");

  const dates = await openSection(dialog, "Datas");
  await dates.getByLabel("Início").fill("2026-12-01");
  await dates.getByLabel("Vencimento").fill("2026-12-03");
  await dates.getByRole("button", { name: "Salvar datas" }).click();

  const steps = await openSection(dialog, "Checklists");
  await steps.getByLabel("Nome do checklist").fill("Entrega");
  await steps.getByRole("button", { name: "Adicionar checklist" }).click();
  const checklist = steps.getByRole("article", { name: "Entrega" });
  await checklist.getByLabel("Título do novo item").fill("Revisar");
  await checklist.getByRole("button", { name: "Adicionar item" }).click();
  await expect(checklist.getByLabel("Revisar", { exact: true })).toBeVisible();
  await checklist.getByLabel("Título do novo item").fill("Publicar");
  await checklist.getByRole("button", { name: "Adicionar item" }).click();
  await expect(checklist.getByLabel("Publicar", { exact: true })).toBeVisible();
  await checklist.getByLabel("Publicar", { exact: true }).click();
  await expect(checklist.getByLabel("Publicar", { exact: true })).toBeChecked();
  await checklist.getByRole("button", { name: "Subir Publicar" }).click();
  await expect(checklist.locator(".card-check > span")).toHaveText(["Publicar", "Revisar"]);

  const labels = await openSection(dialog, "Etiquetas");
  await labels.getByLabel("Nome da etiqueta").fill("Crítico");
  await labels.getByRole("button", { name: "Criar etiqueta" }).click();
  await labels.getByRole("checkbox", { name: "Crítico" }).click();
  await expect(labels.getByRole("checkbox", { name: "Crítico" })).toBeChecked();

  const fields = await openSection(dialog, "Campos personalizados");
  await fields.getByLabel("Nome do campo").fill("Estimativa");
  await fields.getByLabel("Tipo do campo").selectOption("number");
  await fields.getByRole("button", { name: "Criar campo" }).click();
  await fields.getByLabel("Estimativa").fill("5");
  await fields.getByRole("button", { name: "Salvar valor" }).click();
  await expect
    .poll(async () => {
      const response = await page.request.get(details, { headers: { Authorization: `Bearer ${token}` } });
      return Object.values((await response.json()).fields);
    })
    .toContain(5);

  const comments = await openSection(dialog, "Comentários");
  await comments.getByLabel("Novo comentário").fill("Pronto para revisão");
  await comments.getByLabel("Mencionar participantes").selectOption({ label: "Host" });
  await comments.getByRole("button", { name: "Publicar comentário" }).click();
  await expect(comments.getByText("Pronto para revisão")).toBeVisible();
  await expect(comments.getByText("@Host", { exact: true })).toBeVisible();

  const dependencies = await openSection(dialog, "Dependências");
  await dependencies.getByLabel("Cartão relacionado").selectOption({ label: "Destination card" });
  await dependencies.getByRole("button", { name: "Vincular cartão" }).click();
  await expect(dependencies.getByRole("listitem").filter({ hasText: "Bloqueia Destination card" })).toBeVisible();

  await dialog.getByRole("button", { name: "Fechar edição" }).click();
  const tile = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Primary card", exact: true }) });
  await expect(tile.getByText("Crítico")).toBeVisible();
  await expect(tile.getByText("03/12/2026")).toBeVisible();
  await expect(tile.getByLabel("1 de 2 itens concluídos")).toBeVisible();
  await reopen();
  await expect(dialog.getByRole("textbox", { name: "Descrição rica" })).toContainText("Milestone");
});

test("previews images, plays and seeks video, and restores an archived attachment", async ({ page }) => {
  const { dialog, reopen } = await openCard(page, "Card media flow", "Media card");
  const assets = await openSection(dialog, "Anexos e capa");
  const input = assets.getByLabel("Arquivo para anexar");
  const send = assets.getByRole("button", { name: "Enviar anexo" });

  await input.setInputFiles({
    name: "pixel.gif",
    mimeType: "image/gif",
    buffer: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
  });
  await send.click();
  const image = assets.getByRole("article", { name: "pixel.gif" });
  await expect
    .poll(() => image.getByRole("img").evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBe(1);
  await image.getByRole("button", { name: "Usar imagem como capa" }).click();
  await expect(assets.getByRole("img", { name: "Capa do cartão" })).toBeVisible();

  await input.setInputFiles({
    name: "sample.webm",
    mimeType: "video/webm",
    buffer: readFileSync(new URL("../../packages/test-support/fixtures/sample.webm", import.meta.url)),
  });
  await send.click();
  const movie = assets.locator("video[aria-label='sample.webm']");
  await expect(movie).toBeVisible();
  await expect.poll(() => movie.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(1);
  await movie.evaluate(async (video: HTMLVideoElement) => {
    video.muted = true;
    await video.play();
    video.pause();
    video.currentTime = 0.7;
  });
  await expect
    .poll(() => movie.evaluate((video: HTMLVideoElement) => !video.seeking && video.currentTime >= 0.6))
    .toBe(true);

  await image.getByRole("button", { name: "Arquivar anexo" }).click();
  await expect(assets.getByRole("img", { name: "Capa do cartão" })).toHaveCount(0);
  await expect(image).toHaveCount(0);
  await dialog.getByRole("checkbox", { name: "Mostrar itens arquivados" }).check();
  await image.getByRole("button", { name: "Restaurar anexo" }).click();
  await expect(image.getByRole("img", { name: "pixel.gif" })).toBeVisible();

  await dialog.getByRole("button", { name: "Fechar edição" }).click();
  await reopen();
  await openSection(dialog, "Anexos e capa");
  await expect(assets.getByRole("article", { name: "pixel.gif" })).toBeVisible();
  await expect(movie).toBeVisible();
});
