import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dataDir = mkdtempSync(join(tmpdir(), "agent-trace-e2e-"));
try {
  const command = fileURLToPath(import.meta.resolve("@playwright/test/cli"));
  const result = spawnSync(process.execPath, [command, "test", ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, AGENT_TRACE_E2E_DATA_DIR: dataDir },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
