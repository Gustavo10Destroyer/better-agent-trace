import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import type { AxeResults } from "axe-core";
import { seedVisualWorkspace } from "../fixtures/visual-workspace.js";

const axePath = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const visualDirectory = process.env.AGENT_TRACE_VISUAL_DIR;

async function scan(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.mouse.move(2, 2);
  await page.waitForTimeout(250);
  await page.addScriptTag({ path: axePath });
  return (await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run: (context: Document) => Promise<AxeResults> } }).axe;
    return axe.run(document);
  })) as AxeResults;
}

async function expectSidebarLayout(page: Page) {
  const metrics = await page.locator(".sidebar").evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const row = element.querySelector('.workspace-links button[aria-current="page"]')?.getBoundingClientRect();
    return {
      overflow: element.scrollWidth - element.clientWidth,
      left: row ? row.left - bounds.left : null,
      right: row ? bounds.right - row.right : null,
    };
  });
  expect(metrics.overflow, "sidebar horizontal overflow").toBeLessThanOrEqual(1);
  expect(metrics.left, "sidebar active workspace").not.toBeNull();
  expect(Math.abs((metrics.left ?? 0) - (metrics.right ?? 0)), "balanced sidebar gutters").toBeLessThanOrEqual(2);
}

async function expectAccessible(page: Page, name: string) {
  const results = await scan(page);
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.map((node) => node.target),
  }));
  expect(violations, `${name}: ${JSON.stringify(violations, null, 2)}`).toEqual([]);
}

test("keeps the main flows keyboard and screen reader accessible", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 980 });
  const demo = await seedVisualWorkspace(page, "Atlas Studio Acessível");
  const capture = async (name: string) => {
    if (!visualDirectory) return;
    mkdirSync(visualDirectory, { recursive: true });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.screenshot({ path: join(visualDirectory, name), animations: "disabled" });
  };
  await page.goto("/");
  await expectAccessible(page, "connection");
  await page.getByLabel("Credencial local").fill(demo.token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Workspaces" })).toBeVisible();

  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Pular para o conteúdo" });
  await expect(skip).toBeFocused();
  await capture("26-skip-link-foco.png");
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main-content")).toBeFocused();

  await page
    .getByRole("navigation", { name: "Workspaces" })
    .getByRole("button", { name: demo.workspaceName, exact: true })
    .click();
  await expect(page.getByRole("heading", { name: demo.boardTitle })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Sincronizado" })).toBeVisible();
  await expectSidebarLayout(page);
  await expectAccessible(page, "kanban light");

  const filterTrigger = page.getByRole("region", { name: "Kanban" }).getByRole("button", { name: /^Filtros/ });
  await filterTrigger.click();
  const filters = page.getByRole("dialog", { name: "Filtros do quadro" });
  await expect(filters).toBeVisible();
  await expectAccessible(page, "filters");
  await page.keyboard.press("Escape");
  await expect(filters).toBeHidden();
  await expect(filterTrigger).toBeFocused();

  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Busca global" });
  await expect(search).toBeVisible();
  await expect(search.getByRole("searchbox", { name: "Buscar em todo o Agent Trace" })).toBeFocused();
  await expectAccessible(page, "search");
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();

  await page.getByRole("button", { name: "Configurações do workspace" }).click();
  await expect(page.getByRole("heading", { name: "Configurações", exact: true })).toBeVisible();
  await expectAccessible(page, "workspace settings");
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  await page.waitForTimeout(500);
  await expectAccessible(page, "timeline");
  await page.getByRole("button", { name: "Checkpoints", exact: true }).click();
  await page.waitForTimeout(500);
  await expectAccessible(page, "checkpoints");
  await page.getByRole("button", { name: "Agentes", exact: true }).click();
  await page.waitForTimeout(500);
  await expectAccessible(page, "agents");
  await page.getByRole("button", { name: "Quadros", exact: true }).click();

  const templates = page.getByRole("dialog", { name: "Templates" });
  await page.getByRole("button", { name: "Templates", exact: true }).click();
  await expect(templates).toBeVisible();
  await expectAccessible(page, "templates");
  await page.keyboard.press("Escape");
  await expect(templates).toBeHidden();

  const automations = page.getByRole("dialog", { name: "Automações do quadro" });
  await page.getByRole("button", { name: "Automações do quadro" }).click();
  await expect(automations).toBeVisible();
  await expectAccessible(page, "automations");
  await page.keyboard.press("Escape");
  await expect(automations).toBeHidden();

  const selectCards = page.getByRole("button", { name: "Selecionar cartões" });
  await selectCards.click();
  await expect(selectCards).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page, "bulk selection");
  await selectCards.click();
  await expect(selectCards).toHaveAttribute("aria-pressed", "false");

  const archive = page.getByRole("button", { name: "Arquivo" });
  await archive.click();
  await expect(archive).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page, "archive");
  await archive.click();

  const boardNavigation = page.getByRole("navigation", { name: "Quadros do workspace" });
  await boardNavigation.getByRole("button", { name: "Pesquisa", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pesquisa" })).toBeVisible();
  await expectAccessible(page, "sparse board");
  await boardNavigation.getByRole("button", { name: demo.boardTitle, exact: true }).click();
  await expect(page.getByRole("button", { name: demo.cardTitle, exact: true })).toBeVisible();

  const detail = page.locator(".detail-dialog");
  const card = page.getByRole("button", { name: demo.cardTitle, exact: true });
  await card.click();
  await expect(detail).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(document.querySelector(".detail-dialog")?.contains(document.activeElement))),
    )
    .toBe(true);
  await expectAccessible(page, "card detail light");
  const labels = detail.getByRole("button", { name: "Etiquetas" });
  await labels.click();
  const labelDialog = detail.getByRole("dialog", { name: "Etiquetas" });
  await expect(labelDialog).toBeVisible();
  await expectAccessible(page, "card labels");
  await page.keyboard.press("Escape");
  await expect(labelDialog).toBeHidden();
  await expect(labels).toBeFocused();
  await detail.getByRole("button", { name: "Fechar cartão" }).click();
  await expect(detail).toBeHidden();
  await expect(card).toBeFocused();

  const dragHandle = page.getByRole("button", { name: `Arrastar cartão ${demo.cardTitle}` });
  await dragHandle.focus();
  await expect
    .poll(() => dragHandle.evaluate((element) => getComputedStyle(element.closest(".card-quick-actions")!).opacity))
    .toBe("1");
  await page.keyboard.press("Space");
  await expect(page.locator(".drag-card-preview")).toBeVisible();
  await expect(dragHandle).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.locator(".drag-card-preview")).toHaveCount(0);
  await expect(
    page
      .locator('[role="status"]')
      .filter({ hasText: /Movimento cancelado/ })
      .first(),
  ).toBeAttached();
  await expect(dragHandle).toBeFocused();

  await page.getByRole("button", { name: "Alterar tema" }).click();
  await page.getByRole("menuitemradio", { name: "Escuro" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expectAccessible(page, "kanban dark");
  await card.click();
  await expect(detail).toBeVisible();
  await expectAccessible(page, "card detail dark");
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();

  await page.setViewportSize({ width: 768, height: 900 });
  await expectSidebarLayout(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectAccessible(page, "kanban mobile dark");
  for (const target of [".card-completion", ".card-quick-actions .icon-button", ".card-quick-actions .drag-handle"]) {
    const box = await page.locator(target).first().boundingBox();
    expect(box?.width ?? 0, target).toBeGreaterThanOrEqual(24);
    expect(box?.height ?? 0, target).toBeGreaterThanOrEqual(24);
  }

  const openNavigation = page.getByRole("button", { name: "Abrir navegação" });
  await openNavigation.click();
  await expect(openNavigation).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Fechar menu" })).toBeFocused();
  await expectSidebarLayout(page);
  await capture("27-gaveta-mobile-escura.png");
  await expect(page.locator("main#main-content")).toHaveAttribute("inert", "");
  await expectAccessible(page, "mobile navigation");
  await page.keyboard.press("Escape");
  await expect(openNavigation).toHaveAttribute("aria-expanded", "false");
  await expect(openNavigation).toBeFocused();
  await expect(page.locator("main#main-content")).not.toHaveAttribute("inert", "");

  await card.click();
  await expect(detail).toBeVisible();
  await expectAccessible(page, "card detail mobile dark");
  await detail.getByRole("button", { name: "Ir para propriedades" }).click();
  await expect(detail.getByRole("heading", { name: "Propriedades" })).toBeInViewport();
  await expectAccessible(page, "card properties mobile dark");
  await detail.getByRole("button", { name: "Etiquetas" }).click();
  await expect(labelDialog).toBeVisible();
  await expectAccessible(page, "card labels mobile dark");
  await page.keyboard.press("Escape");
  await expect(labelDialog).toBeHidden();
  await expect(detail.getByRole("button", { name: "Etiquetas" })).toBeFocused();

  await page.emulateMedia({ reducedMotion: "reduce" });
  const transition = await page
    .locator(".card-quick-actions")
    .first()
    .evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration));
  expect(transition).toBeLessThan(0.001);
});
