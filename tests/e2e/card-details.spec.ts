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
  const dialog = page.locator(".detail-dialog");
  async function reopen() {
    await cardButton.click();
    await expect(dialog.getByRole("heading", { name: "Descrição", exact: true })).toBeVisible();
  }
  await reopen();
  return { cardButton, dialog, reopen, details: `/api/v1${boardPath}/cards/${card.id}/details`, token };
}

async function openProperty(dialog: Locator, title: string) {
  await dialog.getByRole("button", { name: new RegExp(`^${title}`) }).click();
  return dialog.getByRole("dialog", { name: title, exact: true });
}

test("edits the Markdown document and manages related card details", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { dialog, details, token, reopen } = await openCard(page, "Card metadata flow", "Primary card");
  const markdown = ["# Milestone", "", "**Status** ready", "", "~~~python", "ready = True", "~~~"].join("\n");

  await dialog.getByRole("button", { name: "Markdown", exact: true }).click();
  await dialog.getByLabel("Descrição em Markdown").fill(markdown);
  await dialog.getByRole("button", { name: "Texto rico" }).click();
  await expect(dialog.getByRole("textbox", { name: "Descrição rica" })).toContainText("Milestone");
  await expect(dialog.locator(".card-code code .syntax-token").first()).toBeVisible({ timeout: 10_000 });
  await dialog.getByRole("button", { name: "Copiar código" }).click();
  await expect(dialog.getByRole("button", { name: "Copiado" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("ready = True");

  await expect
    .poll(async () => {
      const response = await page.request.get(details, { headers: { Authorization: `Bearer ${token}` } });
      return (await response.json()).description?.markdown ?? "";
    })
    .toContain("ready = True");

  const dates = await openProperty(dialog, "Datas");
  await dates.getByLabel("Início").fill("2026-12-01");
  await dates.getByLabel("Vencimento").fill("2026-12-03");
  await dates.getByRole("button", { name: "Salvar datas" }).click();

  await expect(dialog.getByRole("button", { name: /^Datas/ })).toContainText("03/12");
  if (await dialog.getByRole("dialog").count()) await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Adicionar conteúdo" }).click();
  await dialog.getByRole("menuitem", { name: "Checklist", exact: true }).click();
  const steps = dialog.getByRole("region", { name: "Checklists" });
  await steps.getByLabel("Nome do checklist").fill("Entrega");
  await steps.getByRole("button", { name: "Adicionar checklist" }).click();
  const checklist = steps.getByRole("article", { name: "Entrega" });
  await checklist.getByRole("button", { name: "Adicionar item" }).click();
  await checklist.getByLabel("Título do novo item").fill("Revisar");
  await checklist.getByRole("button", { name: "Adicionar item" }).click();
  await expect(checklist.getByLabel("Revisar", { exact: true })).toBeVisible();
  await checklist.getByLabel("Título do novo item").fill("Publicar");
  await checklist.getByRole("button", { name: "Adicionar item" }).click();
  await expect(checklist.getByLabel("Publicar", { exact: true })).toBeVisible();
  await checklist.getByLabel("Publicar", { exact: true }).click();
  await expect(checklist.getByLabel("Publicar", { exact: true })).toBeChecked();
  await checklist.getByRole("button", { name: "Ações do item Publicar" }).click();
  await dialog.getByRole("menuitem", { name: "Subir Publicar" }).click();
  await expect(checklist.getByRole("listitem").first().getByLabel("Publicar", { exact: true })).toBeChecked();

  const labels = await openProperty(dialog, "Etiquetas");
  await labels.getByRole("button", { name: "Nova etiqueta" }).click();
  await labels.getByLabel("Nome da etiqueta").fill("Crítico");
  await labels.getByRole("button", { name: "Criar etiqueta" }).click();
  await labels.getByRole("checkbox", { name: "Crítico" }).click();
  await expect(labels.getByRole("checkbox", { name: "Crítico" })).toBeChecked();

  if (await dialog.getByRole("dialog").count()) await page.keyboard.press("Escape");
  const fields = await openProperty(dialog, "Campos personalizados");
  await fields.getByRole("button", { name: "Novo campo" }).click();
  await fields.getByLabel("Nome do campo").fill("Estimativa");
  await fields.getByLabel("Tipo do campo").selectOption("number");
  await fields.getByRole("button", { name: "Criar campo" }).click();
  await fields.getByRole("spinbutton", { name: "Estimativa", exact: true }).fill("5");
  await fields.getByRole("button", { name: "Salvar valor" }).click();
  await expect
    .poll(async () => {
      const response = await page.request.get(details, { headers: { Authorization: `Bearer ${token}` } });
      return Object.values((await response.json()).fields);
    })
    .toContain(5);

  if (await dialog.getByRole("dialog").count()) await page.keyboard.press("Escape");
  const comments = dialog.getByRole("region", { name: "Atividade" });
  await comments.getByLabel("Novo comentário").fill("Pronto para revisão");
  await comments.getByRole("button", { name: "Mencionar participantes" }).click();
  await dialog.getByRole("checkbox", { name: "Host" }).check();
  if (await dialog.getByRole("dialog").count()) await page.keyboard.press("Escape");
  await comments.getByRole("button", { name: "Publicar comentário" }).click();
  await expect(comments.getByText("Pronto para revisão")).toBeVisible();
  await expect(comments.getByText("@Host", { exact: true })).toBeVisible();

  const dependencies = await openProperty(dialog, "Dependências");
  await dependencies.getByLabel("Cartão relacionado").selectOption({ label: "Destination card" });
  await dependencies.getByRole("button", { name: "Vincular cartão" }).click();
  await expect(dialog.locator(".dependency-links li").filter({ hasText: /Bloqueia.*Destination card/ })).toBeVisible();

  await dialog.getByRole("button", { name: "Fechar cartão" }).click();
  const tile = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Primary card", exact: true }) });
  await expect(tile.getByText("Crítico")).toBeVisible();
  await expect(tile.getByText("03/12")).toBeVisible();
  await expect(tile.getByLabel("1 de 2 itens concluídos")).toBeVisible();
  await reopen();
  await expect(dialog.getByRole("textbox", { name: "Descrição rica" })).toContainText("Milestone");
});

test("previews images, plays and seeks video, and restores an archived attachment", async ({ page }, testInfo) => {
  const { dialog, reopen } = await openCard(page, `Card media flow ${testInfo.repeatEachIndex}`, "Media card");
  const assets = dialog.getByRole("region", { name: /^Anexos/ });
  const input = dialog.locator('input[type="file"]');

  await input.setInputFiles({
    name: "pixel.gif",
    mimeType: "image/gif",
    buffer: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
  });
  const image = assets.getByRole("article", { name: "pixel.gif" });
  await expect
    .poll(() => image.getByRole("img").evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBe(1);
  await image.getByRole("button", { name: "Ações do anexo pixel.gif" }).click();
  await dialog.getByRole("menuitem", { name: "Usar imagem como capa" }).click();
  await expect(dialog.getByRole("img", { name: "Capa do cartão" })).toBeVisible();
  await expect(assets.getByRole("button", { name: "Anexar arquivo" })).toBeEnabled();

  await input.setInputFiles({
    name: "sample.webm",
    mimeType: "video/webm",
    buffer: readFileSync(new URL("../../packages/test-support/fixtures/sample.webm", import.meta.url)),
  });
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

  await assets.getByRole("button", { name: "Lista", exact: true }).click();
  await assets.getByRole("button", { name: "Visualizar sample.webm" }).click();
  const videoPreview = assets.getByRole("region", { name: "Prévia de sample.webm" });
  await expect(videoPreview.locator("video")).toBeVisible();
  const closePreview = videoPreview.getByRole("button", { name: "Fechar visualização" });
  await closePreview.hover();
  await expect(dialog.getByRole("tooltip", { name: "Fechar visualização" })).toHaveCount(1);
  await closePreview.press("Escape");
  await expect(videoPreview).toHaveCount(0);
  await expect(assets.getByRole("button", { name: "Visualizar sample.webm" })).toBeFocused();
  await assets.getByRole("button", { name: "Ícones grandes" }).click();

  await image.getByRole("button", { name: "Ações do anexo pixel.gif" }).click();
  await dialog.getByRole("menuitem", { name: "Arquivar anexo" }).click();
  await expect(dialog.getByRole("img", { name: "Capa do cartão" })).toHaveCount(0);
  await expect(image).toHaveCount(0);
  await dialog.getByRole("button", { name: "Ações do cartão", exact: true }).click();
  await dialog.getByRole("menuitem", { name: "Mostrar itens arquivados" }).click();
  await image.getByRole("button", { name: "Ações do anexo pixel.gif" }).click();
  await dialog.getByRole("menuitem", { name: "Restaurar anexo" }).click();
  await expect(image.getByRole("img", { name: "pixel.gif" })).toBeVisible();

  await dialog.getByRole("button", { name: "Fechar cartão" }).click();
  await reopen();
  await expect(assets.getByRole("article", { name: "pixel.gif" })).toBeVisible();
  await expect(movie).toBeVisible();
});

test("switches attachment layouts and pans and zooms an embedded image", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  const { dialog, reopen } = await openCard(page, "Revisão de anexos", "Materiais da campanha");
  const directory = process.env.AGENT_TRACE_VISUAL_DIR;
  const input = dialog.getByLabel("Arquivo para anexar");
  const assets = dialog.getByRole("region", { name: /^Anexos/ });
  const picture = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1440;
    canvas.height = 960;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#e9e6fc";
    context.fillRect(0, 0, 1440, 960);
    context.fillStyle = "#282353";
    context.fillRect(0, 0, 1440, 280);
    context.fillStyle = "#f5f2ff";
    context.font = "bold 88px sans-serif";
    context.fillText("Campanha de lançamento", 90, 165);
    for (const [index, color] of ["#6056b6", "#8069d1", "#a78de4"].entries()) {
      context.fillStyle = color;
      context.fillRect(90 + index * 430, 350, 400, 480);
    }
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await input.setInputFiles({ name: "campanha.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") });
  const trigger = assets.getByRole("button", { name: "Visualizar campanha.png" });
  await expect(trigger).toBeVisible();
  for (const name of ["Briefing.txt", "Revisões.txt"]) {
    await input.setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("Material de referência.") });
    await expect(assets.getByRole("article", { name })).toBeVisible();
  }

  const grid = assets.getByRole("button", { name: "Ícones grandes" });
  const list = assets.getByRole("button", { name: "Lista", exact: true });
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  if (directory) await page.screenshot({ path: join(directory, "attachments-grid.png"), animations: "disabled" });
  await list.click();
  await expect(list).toHaveAttribute("aria-pressed", "true");
  if (directory) await page.screenshot({ path: join(directory, "attachments-list.png"), animations: "disabled" });
  const download = page.waitForEvent("download");
  await assets.getByRole("link", { name: "Baixar Briefing.txt" }).click();
  expect((await download).suggestedFilename()).toBe("Briefing.txt");

  await trigger.press("Enter");
  const viewer = assets.getByRole("region", { name: "Prévia de campanha.png" });
  const viewport = viewer.getByRole("region", { name: "Área da imagem" });
  const image = viewer.getByRole("img", { name: "campanha.png" });
  const level = viewer.getByLabel("Nível de zoom");
  const width = () => image.evaluate((element) => element.getBoundingClientRect().width);
  await expect(viewport).toBeFocused();
  const fit = await width();
  await viewport.press("Equal");
  await expect.poll(width).toBeGreaterThan(fit);
  await viewer.getByRole("button", { name: "Diminuir zoom" }).click();
  await expect.poll(width).toBe(fit);
  await viewer.getByRole("button", { name: "Tamanho original" }).click();
  await expect(level).toHaveText("100%");
  await expect.poll(width).toBe(1440);

  const before = await viewport.evaluate((element) => element.scrollLeft);
  const bounds = (await viewport.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 - 100, bounds.y + bounds.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(before);

  await viewer.getByRole("button", { name: "Ajustar à área" }).click();
  await expect.poll(width).toBe(fit);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await dialog.getByRole("button", { name: "Fechar cartão" }).click();
  await reopen();
  await expect(list).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await trigger.click();
  await expect(image).toBeVisible();
  await expect.poll(width).toBeLessThan(fit);
  if (directory) {
    await assets.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(directory, "attachments-preview-mobile.png"), animations: "disabled" });
  }
  await viewer.getByRole("button", { name: "Fechar visualização" }).click();
  await expect(viewer).toHaveCount(0);
});

test("uses slash commands, selection formatting, rich paste, and language search", async ({ page }) => {
  const { dialog, details, token } = await openCard(page, "Editor interactions", "Editor card");
  const editor = dialog.getByRole("textbox", { name: "Descrição rica" });
  await editor.click();
  await page.keyboard.type("/");
  await expect(dialog.getByRole("listbox", { name: "Comandos de barra" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("listbox", { name: "Comandos de barra" })).toHaveCount(0);
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/Titulo 2");
  await expect(dialog.getByRole("option", { name: "Título 2", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("Plano de revisão");
  await expect(editor.getByRole("heading", { level: 2, name: "Plano de revisão" })).toBeVisible();
  await page.keyboard.press("Shift+Home");
  const bubble = dialog.getByRole("toolbar", { name: "Formatação do texto" });
  await expect(bubble).toBeVisible();
  await bubble.getByRole("button", { name: "Negrito" }).click();
  await expect(editor.locator("h2 strong")).toHaveText("Plano de revisão");

  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await editor.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      "<p>Colado com <em>formatação</em> e <a href='https://example.org/guia'>um link</a>.</p>",
    );
    clipboardData.setData("text/plain", "Colado com formatação e um link.");
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(editor.locator("em")).toHaveText("formatação");
  await expect(editor.getByRole("link", { name: "um link" })).toHaveAttribute("href", "https://example.org/guia");

  await dialog.getByRole("button", { name: "Markdown", exact: true }).click();
  const source = dialog.getByLabel("Descrição em Markdown");
  await source.fill((await source.inputValue()) + "\n\n```javascript\nprint('ok')\n```");
  await dialog.getByRole("button", { name: "Texto rico" }).click();
  const code = dialog.locator(".card-code pre code");
  await expect(code).toHaveText("print('ok')");
  await expect(code).toHaveAttribute("spellcheck", "false");
  await dialog.getByRole("button", { name: "Linguagem do bloco: javascript" }).click();
  await dialog.getByRole("textbox", { name: "Buscar linguagem" }).fill("python");
  await dialog.getByRole("textbox", { name: "Buscar linguagem" }).press("Enter");
  await expect(dialog.getByRole("button", { name: "Linguagem do bloco: python" })).toBeVisible();
  await expect(code.locator(".syntax-token").first()).toBeVisible();
  await expect
    .poll(async () => {
      const response = await page.request.get(details, { headers: { Authorization: `Bearer ${token}` } });
      return (await response.json()).description?.markdown;
    })
    .toContain("```python");
});

test("retains an autosave conflict draft and retries a failed save", async ({ page }) => {
  const { dialog, details, token, reopen } = await openCard(page, "Editor conflict workspace", "Conflict card");
  const headers = { Authorization: `Bearer ${token}` };
  const existing = await (await page.request.get(details, { headers })).json();
  const initial = await page.request.patch(details, {
    headers,
    data: {
      revision: existing.card.revision,
      command: { type: "description.set", value: { format: "markdown", markdown: "Descrição original" } },
    },
  });
  expect(initial.ok()).toBeTruthy();
  const { revision } = await initial.json();
  await expect(dialog.getByRole("textbox", { name: "Descrição rica" })).toHaveText("Descrição original");
  let simulatedConflict = false;
  await page.route(details, async (route) => {
    if (route.request().method() === "PATCH" && !simulatedConflict) {
      simulatedConflict = true;
      const conflict = await page.request.patch(details, {
        headers,
        data: {
          revision,
          command: {
            type: "description.block.replace",
            index: 0,
            value: { format: "markdown", markdown: "Versão de outra sessão" },
          },
        },
      });
      expect(conflict.ok()).toBeTruthy();
    }
    await route.continue();
  });
  await dialog.getByRole("button", { name: "Markdown", exact: true }).click();
  await dialog.getByLabel("Descrição em Markdown").fill("Meu rascunho local");
  await expect(dialog.getByText(/outra sessão/)).toBeVisible();
  await page.unroute(details);
  await dialog.getByRole("button", { name: "Fechar cartão" }).click();
  await reopen();
  await expect(dialog.getByLabel("Descrição em Markdown")).toHaveValue("Meu rascunho local");
  await expect(dialog.getByText(/outra sessão/)).toBeVisible();
  await page.route(
    details,
    async (route) =>
      route.request().method() === "PATCH"
        ? route.fulfill({ status: 503, json: { error: { code: "TEST", message: "Unavailable", requestId: "test" } } })
        : route.continue(),
    { times: 1 },
  );
  await dialog.getByRole("button", { name: "Salvar meu rascunho" }).click();
  await expect(dialog.getByText(/Falha ao salvar/)).toBeVisible();
  await expect(dialog.getByLabel("Descrição em Markdown")).toHaveValue("Meu rascunho local");
  await dialog.getByRole("button", { name: "Tentar salvar" }).click();
  await expect(dialog.getByRole("status").filter({ hasText: "Salvo" })).toBeVisible();
  const saved = await (await page.request.get(details, { headers })).json();
  expect(saved.description.markdown).toBe("Meu rascunho local");
  await dialog.getByLabel("Descrição em Markdown").fill("Salvo ao fechar");
  await dialog.getByRole("button", { name: "Fechar cartão" }).click();
  await expect
    .poll(async () => {
      const response = await page.request.get(details, { headers });
      return (await response.json()).description?.markdown;
    })
    .toBe("Salvo ao fechar");
});

test("keeps checklist text, focus, and the content button stable during a pending or rejected toggle", async ({
  page,
}) => {
  const { dialog, details, token } = await openCard(page, "Checklist stability", "Checklist card");
  const headers = { Authorization: `Bearer ${token}` };
  async function change(command: object) {
    const current = await (await page.request.get(details, { headers })).json();
    const response = await page.request.patch(details, { headers, data: { revision: current.card.revision, command } });
    expect(response.ok()).toBe(true);
  }
  await change({ type: "checklist.create", title: "Validação" });
  const current = await (await page.request.get(details, { headers })).json();
  const checklistId = current.checklists[0].id;
  await change({ type: "checklistItem.create", checklistId, title: "Testar foco" });
  await change({ type: "checklistItem.create", checklistId, title: "Testar progresso" });

  const toggle = dialog.getByRole("checkbox", { name: "Testar foco" });
  const other = dialog.getByRole("checkbox", { name: "Testar progresso" });
  const otherTitle = dialog.getByRole("textbox", { name: "Renomear item Testar progresso" });
  const progress = dialog.getByRole("progressbar", { name: "Progresso de Validação" });
  const content = dialog.getByRole("button", { name: "Adicionar conteúdo" });
  let finish!: () => void;
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(details, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    await hold;
    await route.fulfill({
      status: 409,
      json: { error: { code: "REVISION_CONFLICT", message: "Card changed.", requestId: "test" } },
    });
  });

  try {
    await toggle.focus();
    await page.keyboard.press("Space");
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-disabled", "true");
    await expect(other).toHaveCSS("opacity", "1");
    await expect(otherTitle).toHaveCSS("opacity", "1");
    await expect(content).toBeEnabled();
    await expect(content).toHaveCSS("opacity", "1");
    await expect(progress).toHaveAttribute("value", "1");
  } finally {
    finish();
  }

  await expect(dialog.getByRole("alert")).toContainText("mudou desde a última leitura");
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeFocused();
  await expect(progress).toHaveAttribute("value", "0");
  await page.unroute(details);
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-disabled", "false");
  await expect(toggle).toBeChecked();
  await expect(progress).toHaveAttribute("value", "1");
});
