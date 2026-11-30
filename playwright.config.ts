import { defineConfig } from "@playwright/test";

const dataDir = process.env.AGENT_TRACE_E2E_DATA_DIR;
if (!dataDir) throw new Error("Run pnpm test:e2e to allocate a temporary database.");

const port = process.env.AGENT_TRACE_E2E_PORT || "14310";
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL, browserName: "chromium" },
  webServer: {
    command: "pnpm build && pnpm start",
    env: { AGENT_TRACE_PORT: port, AGENT_TRACE_DATA_DIR: dataDir },
    url: `${baseURL}/api/v1/health`,
    reuseExistingServer: false,
  },
});
