import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { seedVisualWorkspace } from "../fixtures/visual-workspace.js";

const destination = process.env.AGENT_TRACE_VISUAL_DIR;
test.skip(!destination, "Set AGENT_TRACE_VISUAL_DIR to capture the seeded review.");

test("captures the visual review in a dense, sparse, and mobile workspace", async ({ page }) => {
  test.setTimeout(60_000);
  const directory = destination!;
  mkdirSync(directory, { recursive: true });
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 980 });
  const demo = await seedVisualWorkspace(page);
  await page.goto("/");
  await page.getByLabel("Credencial local").fill(demo.token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Workspaces" })
    .getByRole("button", { name: demo.workspaceName, exact: true })
    .click();
  await expect(page.getByRole("heading", { name: demo.boardTitle })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sincronizado" })).toBeVisible();
  const backlog = page.getByRole("region", { name: "Backlog" }).locator(".kanban-cards");
  expect(await backlog.evaluate((node) => node.scrollHeight > node.clientHeight)).toBeTruthy();

  async function capture(name: string) {
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.screenshot({ path: join(directory, name), animations: "disabled" });
  }

  await expect(
    page.getByRole("region", { name: "Backlog" }).getByRole("button", { name: "Novo cartão" }),
  ).toBeInViewport();
  await capture("01-kanban-denso.png");
  const dragCard = page.getByRole("button", { name: "Organizar a biblioteca de ícones", exact: true });
  await dragCard.hover();
  const handle = page.getByRole("button", { name: "Arrastar cartão Organizar a biblioteca de ícones" });
  const dropCard = page.getByRole("button", { name: "Revisar edição direta de propriedades", exact: true });
  const from = (await handle.boundingBox())!;
  const to = (await dropCard.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 9, from.y + from.height / 2, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y, { steps: 18 });
  await expect(page.locator(".drag-card-preview")).toBeVisible();
  await expect(page.locator(".card-sortable[data-drop]")).toBeVisible();
  await capture("07-arraste.png");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".drag-card-preview")).toHaveCount(0);

  const detail = page.locator(".detail-dialog");
  const mainCard = page.getByRole("button", { name: demo.cardTitle, exact: true });
  await expect(async () => {
    if (!(await detail.isVisible())) await mainCard.click();
    await expect(detail).toBeVisible({ timeout: 250 });
  }).toPass({ timeout: 3_000 });
  await expect(detail.locator(".syntax-token").first()).toBeVisible();
  await expect(detail.getByRole("heading", { name: "Propriedades" })).toBeVisible();
  await page.mouse.move(1180, 118);
  await capture("02-detalhes.png");
  const editor = detail.getByRole("textbox", { name: "Descrição rica" });
  await editor.locator("p").first().click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect(detail.getByRole("toolbar", { name: "Formatação do texto" })).toBeVisible();
  await capture("08-formatacao-inline.png");
  await page.keyboard.press("ArrowRight");
  await detail.getByRole("heading", { name: "Propriedades" }).click();

  const checklists = detail.getByRole("region", { name: "Checklists" });
  await checklists.scrollIntoViewIfNeeded();
  await expect(checklists.getByRole("progressbar")).toHaveCount(2);
  await expect(detail.getByRole("img", { name: "referencia-visual.png" })).toBeVisible();
  await detail.getByRole("region", { name: "Atividade" }).scrollIntoViewIfNeeded();
  await detail.locator(".detail-scroll").evaluate((element) => {
    const attachments = element.querySelector("#checklists-title")!;
    element.scrollTop =
      attachments.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop - 25;
  });
  await page.mouse.move(1160, 260);
  await expect(detail.getByRole("heading", { name: "Propriedades" })).toBeInViewport();
  await capture("03-checklists-anexos-comentarios.png");

  await detail.getByRole("button", { name: "Histórico" }).click();
  const event = detail.getByText("editou a descrição.", { exact: false }).first();
  await expect(event).toBeAttached();
  await detail.getByRole("region", { name: "Atividade" }).scrollIntoViewIfNeeded();
  await page.mouse.move(1160, 260);
  await capture("04-historico.png");

  await detail.getByRole("button", { name: "Fechar cartão" }).click();
  const boardNav = page.getByRole("navigation", { name: "Quadros do workspace" });
  await boardNav.getByRole("button", { name: "Pesquisa", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pesquisa" })).toBeVisible();
  await capture("05-quadro-esparso.png");

  await boardNav.getByRole("button", { name: demo.boardTitle, exact: true }).click();
  await expect(page.getByRole("button", { name: demo.cardTitle, exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: demo.cardTitle, exact: true }).click();
  await expect(detail.getByRole("button", { name: "Ir para propriedades" })).toBeVisible();
  await expect(detail.locator(".syntax-token").first()).toBeVisible();
  await capture("06-detalhes-mobile.png");
  await detail.getByRole("button", { name: "Ir para propriedades" }).click();
  await expect(detail.getByRole("heading", { name: "Propriedades" })).toBeInViewport();
  await detail.getByRole("button", { name: "Etiquetas", exact: true }).click();
  await expect(detail.getByRole("checkbox", { name: "Design system" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail.getByRole("button", { name: "Fechar cartão" })).toBeVisible();
  await detail.getByRole("button", { name: "Fechar cartão" }).click();
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.getByRole("button", { name: "Alterar tema" }).click();
  await page.getByRole("menuitemradio", { name: "Escuro" }).click();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.mouse.move(1420, 80);
  await capture("09-kanban-escuro.png");
  await mainCard.click();
  await expect(detail.locator(".syntax-token").first()).toBeVisible();
  await expect(detail).toHaveCSS("background-color", "rgb(32, 36, 52)");
  await capture("10-detalhes-escuros.png");
  await page.setViewportSize({ width: 390, height: 844 });
  await detail.getByRole("button", { name: "Ir para propriedades" }).click();
  await expect(detail.getByRole("heading", { name: "Propriedades" })).toBeInViewport();
  await detail.getByRole("button", { name: "Etiquetas", exact: true }).click();
  const darkLabels = detail.getByRole("dialog", { name: "Etiquetas" });
  await expect(darkLabels).toHaveCSS("background-color", "rgb(32, 36, 52)");
  await capture("11-propriedades-escuras-mobile.png");

  await page.keyboard.press("Escape");
  await detail.getByRole("button", { name: "Fechar cartão" }).click();
  await expect(detail).toBeHidden();
  const filterTrigger = page
    .getByRole("region", { name: "Kanban" })
    .getByRole("button", { name: /^Filtros(?: \d+)?$/ });
  const filters = page.getByRole("dialog", { name: "Filtros do quadro" });
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.getByRole("button", { name: "Alterar tema" }).click();
  await page.getByRole("menuitemradio", { name: "Claro" }).click();
  await filterTrigger.click();
  await filters.getByRole("combobox", { name: "Conclusão" }).selectOption("open");
  await expect(page.locator(".board-result-count")).toHaveText("29 de 34 cartões");
  await page.mouse.move(1390, 220);
  await capture("23-filtros-kanban.png");
  await filters.getByRole("checkbox", { name: "Anexos" }).check();
  await filters.getByRole("checkbox", { name: "Itens de checklist pendentes" }).check();
  await page.keyboard.press("Escape");
  await expect(page.locator(".board-result-count")).toHaveText("1 de 34 cartões");
  await expect(mainCard).toBeVisible();
  await capture("24-resultado-filtros-kanban.png");

  await boardNav.getByRole("button", { name: "Pesquisa", exact: true }).click();
  await expect(page.locator(".board-result-count")).toHaveText("1 cartão");
  await page.getByRole("button", { name: "Alterar tema" }).click();
  await page.getByRole("menuitemradio", { name: "Escuro" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await boardNav.getByRole("button", { name: "Pesquisa", exact: true }).scrollIntoViewIfNeeded();
  await page.getByRole("searchbox", { name: "Buscar cartões" }).fill("Entrevistar");
  await expect(page.locator(".board-result-count")).toHaveText("1 de 1 cartão");
  await filterTrigger.click();
  await filters.getByRole("checkbox", { name: "Anexos" }).check();
  await expect(page.locator(".board-result-count")).toHaveText("0 de 1 cartão");
  await expect(filters.getByRole("button", { name: "Limpar filtros" })).toBeInViewport();
  await capture("25-filtros-mobile-escuro.png");
  expect(failures).toEqual([]);
});
