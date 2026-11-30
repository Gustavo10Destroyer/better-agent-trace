import { expect, test } from "@playwright/test";

test("loads the compiled frontend and checks the local API", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Agent Trace" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Serviço disponível.");
});

test("recovers from an interrupted request using the keyboard", async ({ page }) => {
  await page.route("**/api/v1/health", (route) => route.abort(), { times: 1 });
  await page.goto("/");
  await expect(page.getByRole("status")).toHaveText("Não foi possível conectar ao serviço.");

  const retry = page.getByRole("button", { name: "Tentar novamente" });
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Serviço disponível.");
});
