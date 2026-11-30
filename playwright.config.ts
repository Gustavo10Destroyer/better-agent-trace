import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:14310";

export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL, browserName: "chromium" },
  webServer: {
    command: "pnpm build && pnpm start",
    env: { AGENT_TRACE_PORT: "14310" },
    url: `${baseURL}/api/v1/health`,
    reuseExistingServer: false,
  },
});
