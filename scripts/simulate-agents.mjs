import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { simulateAgents } from "../packages/test-support/src/simulator.ts";

const { values } = parseArgs({
  options: {
    workspace: { type: "string" },
    "pace-ms": { type: "string" },
    url: { type: "string" },
  },
});
const base = new URL(values.url ?? `http://127.0.0.1:${process.env.AGENT_TRACE_PORT ?? "4310"}`);
if (
  base.protocol !== "http:" ||
  !["127.0.0.1", "localhost"].includes(base.hostname) ||
  base.username ||
  base.password ||
  base.pathname !== "/" ||
  base.search ||
  base.hash
)
  throw new Error("Use a loopback Agent Trace URL.");
const pace = Number(values["pace-ms"] ?? 0);
if (!Number.isSafeInteger(pace) || pace < 0 || pace > 60_000) throw new Error("--pace-ms must be between 0 and 60000.");
const token =
  process.env.AGENT_TRACE_HOST_TOKEN ??
  (await readFile(resolve(process.env.AGENT_TRACE_DATA_DIR ?? "data", "host-token"), "utf8")).trim();

const report = await simulateAgents(base.origin, token, {
  ...(values.workspace ? { workspaceId: values.workspace } : {}),
  pace,
});
console.log(JSON.stringify(report, null, 2));
