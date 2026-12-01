import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page, WebSocketRoute } from "@playwright/test";
import { AgentTraceClient } from "../../packages/client/src/index.js";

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
  await expect(page.locator(".kanban-lane-heading h3 input").first()).toHaveValue("Pronto");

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
  await cardEditor.getByRole("button", { name: "Ações do cartão" }).click();
  await cardEditor.getByRole("menuitem", { name: "Arquivar cartão" }).click();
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
    const dialog = page.locator(".detail-dialog");
    const draft = dialog.getByRole("textbox", { name: "Título do cartão" });
    await draft.fill("Rascunho antigo");
    const peerDialog = peer.locator(".detail-dialog");
    await peerDialog.getByRole("textbox", { name: "Título do cartão" }).fill("Material revisado");
    await peerDialog.getByRole("textbox", { name: "Título do cartão" }).press("Enter");
    await expect(peerDialog.getByRole("heading", { name: "Material revisado", exact: true })).toBeVisible();
    await peerDialog.getByRole("button", { name: "Fechar cartão" }).click();
    await expect(peerLane.getByRole("button", { name: "Material revisado", exact: true })).toBeVisible();

    await draft.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("mudou desde a última leitura");
    await dialog.getByRole("button", { name: "Fechar cartão" }).click();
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

test("updates card order optimistically and rolls back a rejected move", async ({ page }) => {
  await signIn(page);
  await createWorkspace(page, "Kanban rollback");
  await add(page, "quadro", "Entrega");
  await add(page, "lista", "Entrada");
  const source = page.getByRole("region", { name: "Entrada" });
  await expect(source).toBeVisible();
  await add(page, "lista", "Em revisão");
  const destination = page.getByRole("region", { name: "Em revisão" });
  await expect(destination).toBeVisible();
  await add(source, "cartão", "Revisar migração");

  let rejectMove!: () => void;
  const gate = new Promise<void>((resolve) => {
    rejectMove = resolve;
  });
  await page.route(
    /\/cards\/[^/]+\/move$/,
    async (route) => {
      await gate;
      await route.fulfill({
        status: 409,
        json: { error: { code: "ORDER_CONFLICT", message: "The order changed.", requestId: "test" } },
      });
    },
    { times: 1 },
  );
  try {
    const cardButton = source.getByRole("button", { name: "Revisar migração", exact: true });
    await cardButton.hover();
    await dragTo(
      page,
      source.getByRole("button", { name: "Arrastar cartão Revisar migração" }),
      destination.locator(".kanban-cards"),
    );
    await expect(destination.getByRole("button", { name: "Revisar migração", exact: true })).toBeVisible();
    await expect(cardButton).toHaveCount(0);
  } finally {
    rejectMove();
  }
  await expect(page.getByRole("alert")).toContainText("A ordem mudou.");
  await expect(source.getByRole("button", { name: "Revisar migração", exact: true })).toBeVisible();

  const search = page.getByRole("searchbox", { name: "Buscar cartões" });
  await search.fill("sem correspondência");
  await expect(source.getByRole("button", { name: "Revisar migração", exact: true })).toHaveCount(0);
  await search.fill("revisar migracao");
  await expect(source.getByRole("button", { name: "Revisar migração", exact: true })).toBeVisible();
  await source.getByRole("button", { name: "Revisar migração", exact: true }).hover();
  await source.getByRole("button", { name: "Ações do cartão Revisar migração" }).click();
  await page.getByRole("menuitem", { name: "Duplicar cartão" }).click();
  await expect(source.getByRole("button", { name: "Revisar migração (cópia)", exact: true })).toBeVisible();
  await source.getByRole("textbox", { name: "Renomear lista Entrada" }).fill("A fazer");
  await source.getByRole("textbox", { name: "Renomear lista Entrada" }).press("Enter");
  await expect(page.getByRole("region", { name: "A fazer" })).toBeVisible();
});

test("combines date, content, label, and text filters and limits bulk changes to visible cards", async ({
  page,
  baseURL,
}) => {
  await page.clock.setFixedTime(new Date(2026, 11, 10, 12));
  const token = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  const api = new AgentTraceClient(baseURL!, token);
  const { id: workspaceId } = await api.createWorkspace({ name: "Filtros do Kanban" });
  const { id: boardId } = await api.createKanbanItem({ workspaceId, kind: "board" }, "Entregas");
  const board = { workspaceId, boardId };
  const { id: listId } = await api.createKanbanItem({ ...board, kind: "list" }, "Entrada");
  const scope = { ...board, listId, kind: "card" } as const;
  const label = await api.createDefinition(board, { kind: "label", title: "Qualidade", color: "#5874b0" });

  async function createCard(title: string, dueDate: string | null) {
    const card = await api.createKanbanItem(scope, title);
    const address = { ...board, cardId: card.id };
    if (!dueDate) return { ...card, address };
    return {
      ...(await api.changeCard(address, card.revision, { type: "dates.set", startDate: null, dueDate })),
      address,
    };
  }
  const late = await createCard("Ação de revisão", "2026-12-09");
  const done = await createCard("Envio finalizado", "2026-12-09");
  await api.completeCard(scope, done.id, done.revision, true);
  await createCard("Publicação de hoje", "2026-12-10");
  await createCard("Encontro da semana", "2026-12-17");
  await createCard("Entrega posterior", "2026-12-18");
  const unscheduled = await createCard("Ideia sem prazo", null);
  const tagged = await api.changeCard(late.address, late.revision, {
    type: "label.set",
    labelId: label.id,
    selected: true,
  });
  const noted = await api.changeCard(late.address, tagged.revision, {
    type: "comment.create",
    body: "Aguardando revisão.",
    mentionIds: [],
  });
  await api.uploadAttachment(late.address, noted.revision, new File(["evidência"], "evidencia.txt"));

  await signIn(page);
  await page.getByRole("navigation", { name: "Workspaces" }).getByRole("button", { name: "Filtros do Kanban" }).click();
  const lane = page.getByRole("region", { name: "Entrada" });
  const titles = lane.locator(".kanban-card-title");
  await expect(titles).toHaveCount(6);
  const boardCount = page.locator(".board-result-count");
  const trigger = page.getByRole("region", { name: "Kanban" }).getByRole("button", { name: /^Filtros(?: \d+)?$/ });
  const filters = page.getByRole("dialog", { name: "Filtros do quadro" });
  const due = filters.getByRole("combobox", { name: "Vencimento" });

  await trigger.focus();
  await trigger.press("Enter");
  await expect(filters.getByRole("combobox", { name: "Conclusão" })).toBeFocused();
  await due.selectOption("today");
  await expect(titles).toHaveText(["Publicação de hoje"]);
  await due.selectOption("upcoming");
  await expect(titles).toHaveText(["Encontro da semana"]);
  await due.selectOption("none");
  await expect(titles).toHaveText(["Ideia sem prazo"]);
  await due.selectOption("overdue");
  await expect(titles).toHaveText(["Ação de revisão"]);
  await filters.getByRole("checkbox", { name: "Comentários" }).check();
  await filters.getByRole("checkbox", { name: "Anexos" }).check();
  await filters.getByRole("combobox", { name: "Etiqueta" }).selectOption(label.id);
  await expect(trigger).toHaveAccessibleName("Filtros 4");
  await expect(boardCount).toHaveText("1 de 6 cartões");
  await expect(lane.getByRole("button", { name: "Arrastar cartão Ação de revisão" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(filters).toBeHidden();
  await expect(trigger).toBeFocused();

  const search = page.getByRole("searchbox", { name: "Buscar cartões" });
  await search.fill("ideia");
  await expect(lane.getByText("Nenhum resultado")).toBeVisible();
  await search.fill("acao");
  await expect(titles).toHaveText(["Ação de revisão"]);
  await search.clear();
  await page.getByRole("button", { name: "Selecionar cartões" }).click();
  await page.getByRole("button", { name: "Selecionar visíveis" }).click();
  const bulk = page.getByRole("group", { name: "Ações em lote" });
  await expect(bulk.getByRole("status")).toHaveText("1 selecionado");
  await bulk.getByRole("button", { name: "Editar seleção" }).click();
  const edit = page.getByRole("dialog", { name: "Editar seleção" });
  await edit.getByRole("combobox", { name: "Ação" }).selectOption("complete");
  await edit.getByRole("button", { name: "Aplicar a 1 cartão" }).click();
  await expect(titles).toHaveCount(0);
  expect((await api.card(unscheduled.address)).card.completed).toBe(false);

  await trigger.click();
  await filters.getByRole("button", { name: "Limpar filtros" }).click();
  await expect(filters).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(boardCount).toHaveText("6 cartões");
  await expect(titles).toHaveCount(6);
});
