import { createServer } from "node:net";
import { expect, it } from "vitest";
import { busyPorts, checkPort } from "../../../scripts/dev-preflight.js";

it("detects a port that is already in use and clears it after shutdown", async () => {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen({ host: "127.0.0.1", port: 0 }, resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The test server did not expose a TCP address.");

  try {
    expect(await checkPort(address.port)).toBe(false);
    expect(await busyPorts([address.port, address.port])).toEqual([address.port]);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  expect(await checkPort(address.port)).toBe(true);
});
