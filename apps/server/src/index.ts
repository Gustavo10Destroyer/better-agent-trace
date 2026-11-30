import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";

const port = Number(process.env.AGENT_TRACE_PORT ?? 4310);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("AGENT_TRACE_PORT must be an integer from 1 through 65535.");
}

const webRoot = process.argv.includes("--serve-web")
  ? fileURLToPath(new URL("../../web/dist/", import.meta.url))
  : null;
const app = await createApp(webRoot ? { webRoot, logger: true } : { logger: true });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().catch(() => {
      process.exitCode = 1;
    });
  });
}

try {
  await app.listen({ port, host: "127.0.0.1" });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
  await app.close();
}
