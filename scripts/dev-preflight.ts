import { createServer } from "node:net";
import { pathToFileURL } from "node:url";
import { apiPort, webDevPort } from "../apps/server/src/infra/local-config.js";

export function checkPort(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") resolve(false);
      else reject(error);
    });
    server.listen({ host, port, exclusive: true }, () => {
      server.close((error) => (error ? reject(error) : resolve(true)));
    });
  });
}

export async function busyPorts(ports: readonly number[]): Promise<number[]> {
  const unique = [...new Set(ports)];
  const checks = await Promise.all(unique.map(async (port) => ({ port, available: await checkPort(port) })));
  return checks.filter(({ available }) => !available).map(({ port }) => port);
}

async function main() {
  const api = apiPort();
  const web = webDevPort();
  if (api === web) {
    console.error(
      `Agent Trace dev needs distinct ports, but both AGENT_TRACE_PORT and AGENT_TRACE_WEB_PORT are ${api}.`,
    );
    process.exit(1);
  }
  const busy = new Set(await busyPorts([api, web]));
  if (!busy.size) return;

  for (const [role, name, port] of [
    ["API", "AGENT_TRACE_PORT", api],
    ["web", "AGENT_TRACE_WEB_PORT", web],
  ] as const) {
    if (busy.has(port)) {
      console.error(
        `Agent Trace dev cannot start: the ${role} port ${port} is already in use. Stop the process using it or set ${name} to another port.`,
      );
    }
  }
  console.error("`pnpm start` serves the compiled app on the API port, so stop it before running `pnpm dev`.");
  process.exit(1);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) await main();
