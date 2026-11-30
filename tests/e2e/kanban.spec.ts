import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page, WebSocketRoute } from "@playwright/test";

async function signIn(page: Page) {
  const dir = process.env.AGENT_TRACE_E2E_DATA_DIR!;
  await page.goto("/");
  await page.getByLabel("Credencial local").fill(readFileSync(join(dir, "host-token"), "utf8").trim());
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
}

async function createWorkspace(page: Page, title: string) {
  await page.getByRole("button", { name: "Criar workspace", exact: true }).click();
  await page.getByLabel("Nome do workspace").fill(title);
  await page.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

async function add(container: Page | Locator, type: "quadro" | "lista" | "cartão", title: string) {
  const gender = type === "lista" ? ["Nova", "da"] : ["Novo", "do"];
  const field = container.getByLabel(`Título ${gender[1]} ${type}`);
  // The pointer sensor can swallow a click immediately after drop.
  await expect(async () => {
    if (!(await field.isVisible())) await container.getByRole("button", { name: `${gender[0]} ${type}` }).click();
    await expect(field).toBeVisible({ timeout: 200 });
  }).toPass({ timeout: 3_000 });
  await field.fill(title);
  await container.getByRole("button", { name: "Adicionar" }).click();
}

async function dragTo(page: Page, handle: Locator, target: Locator) {
  await handle.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const from = await handle.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("Drag source or destination was not visible.");
  const x = from.x + from.width / 2;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 9, y, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 18 });
  await page.mouse.up();
}

test("orders boards and lists, drags cards between lists, and restores archived cards", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page);
  await createWorkspace(page, "Kanban drag");
  await add(page, "quadro", "Roadmap");
  await expect(page.getByRole("heading", { name: "Roadmap" })).toBeVisible();
  await add(page, "quadro", "Extras");
  await expect(page.getByRole("heading", { name: "Extras" })).toBeVisible();
  const boards = page.getByRole("navigation", { name: "Quadros do workspace" });
  const extrasHandle = boards.getByRole("button", { name: "Arrastar quadro Extras" });
  await extrasHandle.focus();
  await page.keyboard.press("Space");
  await expect(extrasHandle).toHaveAttribute("aria-pressed", "true");
  const keyboardTarget = page.getByRole("status").filter({ hasText: "Destino Roadmap." });
  await expect(async () => {
    if (!(await keyboardTarget.isVisible())) await page.keyboard.press("ArrowLeft");
    await expect(keyboardTarget).toBeVisible({ timeout: 200 });
  }).toPass({ timeout: 3_000 });
  await page.keyboard.press("Space");
  await expect(boards.locator(".board-link > button:not(.drag-handle)")).toHaveText(["Extras", "Roadmap"]);
  await boards.getByRole("button", { name: "Roadmap", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Roadmap" })).toBeVisible();

  await add(page, "lista", "A fazer");
  const todo = page.getByRole("region", { name: "A fazer" });
  await expect(todo).toBeVisible();
  await add(page, "lista", "Pronto");
  const done = page.getByRole("region", { name: "Pronto" });
  await expect(done).toBeVisible();

  await dragTo(
    page,
    done.getByRole("button", { name: "Arrastar lista Pronto" }),
    todo.getByRole("heading", { name: "A fazer" }),
  );
  await expect(page.locator(".kanban-lane-heading h3")).toHaveText(["Pronto", "A fazer"]);

  await add(todo, "cartão", "Publicar guia");
  await expect(todo.getByRole("button", { name: "Publicar guia", exact: true })).toBeVisible();
  await todo.getByRole("button", { name: "Concluir cartão Publicar guia" }).click();
  await expect(todo.getByRole("button", { name: "Concluir cartão Publicar guia" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dragTo(
    page,
    todo.getByRole("button", { name: "Arrastar cartão Publicar guia" }),
    done.locator(".kanban-cards"),
  );
  await expect(todo.getByRole("button", { name: "Publicar guia", exact: true })).toHaveCount(0);
  await expect(done.getByRole("button", { name: "Concluir cartão Publicar guia" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  const cardEditor = page.getByRole("dialog");
  await expect(async () => {
    if (!(await cardEditor.isVisible())) await done.getByRole("button", { name: "Publicar guia", exact: true }).click();
    await expect(cardEditor).toBeVisible({ timeout: 200 });
  }).toPass({ timeout: 3_000 });
  await cardEditor.getByRole("button", { name: "Arquivar cartão" }).click();
  await expect(done.getByRole("button", { name: "Publicar guia", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Arquivo", exact: true }).click();
  const archive = page.getByRole("region", { name: "Arquivo do Kanban" });
  await archive.getByLabel("Itens arquivados").selectOption({ label: "Cartões de Pronto" });
  await expect(archive.getByText("Publicar guia")).toBeVisible();
  await archive.getByRole("button", { name: "Restaurar" }).click();
  await expect(archive.getByText("Nenhum item arquivado.")).toBeVisible();
  await page.getByRole("button", { name: "Arquivo", exact: true }).click();
  await expect(done.getByRole("button", { name: "Publicar guia", exact: true })).toBeVisible();
});

test("synchronizes independent browsers, rejects stale edits, and catches up on reconnect", async ({
  page,
  browser,
}) => {
  await signIn(page);
  await createWorkspace(page, "Kanban shared");
  await add(page, "quadro", "Sprint");
  await expect(page.getByRole("heading", { name: "Sprint" })).toBeVisible();
  await add(page, "lista", "Backlog");
  const lane = page.getByRole("region", { name: "Backlog" });
  await expect(lane).toBeVisible();

  const peer = await browser.newPage({ baseURL: page.url() });
  let disconnected = false;
  let peerRoute: WebSocketRoute | undefined;
  try {
    await peer.routeWebSocket(/\/api\/v1\/workspaces\/[^/]+\/events$/, (route) => {
      if (disconnected) {
        route.close({ code: 1012, reason: "Test disconnect" });
        return;
      }
      peerRoute = route;
      route.connectToServer();
    });
    await signIn(peer);
    await peer.getByRole("navigation", { name: "Workspaces" }).getByRole("button", { name: "Kanban shared" }).click();
    await expect(peer.getByRole("status").filter({ hasText: "Sincronizado" })).toBeVisible();
    const peerLane = peer.getByRole("region", { name: "Backlog" });

    await add(lane, "cartão", "Editar material");
    const original = peerLane.getByRole("button", { name: "Editar material", exact: true });
    await expect(original).toBeVisible();
    await lane.getByRole("button", { name: "Editar material", exact: true }).click();
    await original.click();
    await peer.getByRole("dialog").getByLabel("Título").fill("Material revisado");
    await peer.getByRole("dialog").getByRole("button", { name: "Salvar título" }).click();
    await expect(peerLane.getByRole("button", { name: "Material revisado", exact: true })).toBeVisible();

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Título").fill("Rascunho antigo");
    await dialog.getByRole("button", { name: "Salvar título" }).click();
    await expect(dialog.getByRole("alert")).toContainText("mudou desde a última leitura");
    await dialog.getByRole("button", { name: "Fechar edição" }).click();
    await expect(lane.getByRole("button", { name: "Material revisado", exact: true })).toBeVisible();

    disconnected = true;
    if (!peerRoute) throw new Error("The peer websocket did not connect.");
    await peerRoute.close({ code: 1012, reason: "Test disconnect" });
    await expect(peer.getByRole("status").filter({ hasText: "Reconectando" })).toBeVisible();
    await add(lane, "cartão", "Criado durante a desconexão");
    await expect(lane.getByRole("button", { name: "Criado durante a desconexão", exact: true })).toBeVisible();
    disconnected = false;
    await expect(peer.getByRole("status").filter({ hasText: "Sincronizado" })).toBeVisible();
    await expect(peerLane.getByRole("button", { name: "Criado durante a desconexão", exact: true })).toHaveCount(1);
  } finally {
    await peer.close();
  }
});
