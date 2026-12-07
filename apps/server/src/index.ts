import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";

import { configuredDataDir } from "./infra/database.js";
import { apiPort, publicApiOrigin, webDevPort } from "./infra/local-config.js";

const port = apiPort();
const publicOrigin = publicApiOrigin();
const webRoot = process.argv.includes("--serve-web")
  ? fileURLToPath(new URL("../../web/dist/", import.meta.url))
  : null;
const app = await createApp({
  dataDir: configuredDataDir(),
  port,
  logger: true,
  ...(publicOrigin ? { publicOrigin } : {}),
  ...(webRoot ? { webRoot } : { devWebPort: webDevPort() }),
});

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
