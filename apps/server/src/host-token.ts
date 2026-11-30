import { configuredDataDir, readHostToken } from "./infra/database.js";

try {
  process.stdout.write(`${readHostToken(configuredDataDir())}\n`);
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  process.stderr.write("Start Agent Trace once to create its local host credential.\n");
  process.exitCode = 1;
}
