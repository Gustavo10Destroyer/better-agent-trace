import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test("switches themes before and after pairing and remembers the browser preference", async ({ page }) => {
  const root = page.locator("html");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(root).toHaveCSS("color-scheme", "light dark");
  await expect(root).toHaveCSS("background-color", "rgb(21, 24, 35)");

  const appearance = page.getByRole("button", { name: "Alterar tema" });
  await appearance.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "Sistema" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Claro" }).click();
  await expect(root).toHaveCSS("background-color", "rgb(248, 249, 252)");
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "light");

  const token = readFileSync(join(process.env.AGENT_TRACE_E2E_DATA_DIR!, "host-token"), "utf8").trim();
  await page.getByLabel("Credencial local").fill(token);
  await page.getByRole("button", { name: "Conectar", exact: true }).click();
  const sidebar = page.getByRole("complementary", { name: "Navegação" });
  await sidebar.getByRole("button", { name: "Alterar tema" }).click();
  await expect(page.getByRole("menu")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await page.getByRole("menuitemradio", { name: "Escuro" }).click();
  await expect(sidebar).toHaveCSS("background-color", "rgb(26, 30, 43)");

  const peer = await page.context().newPage();
  try {
    await peer.emulateMedia({ colorScheme: "light" });
    await peer.goto("/");
    await expect(peer.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(peer.locator("html")).toHaveCSS("background-color", "rgb(21, 24, 35)");

    await sidebar.getByRole("button", { name: "Alterar tema" }).click();
    await expect(page.getByRole("menu")).toHaveCSS("background-color", "rgb(32, 36, 52)");
    await page.getByRole("menuitemradio", { name: "Sistema" }).click();
    await expect(peer.locator("html")).not.toHaveAttribute("data-theme", /.+/);
    await expect(peer.locator("html")).toHaveCSS("background-color", "rgb(248, 249, 252)");
  } finally {
    await peer.close();
  }
});
