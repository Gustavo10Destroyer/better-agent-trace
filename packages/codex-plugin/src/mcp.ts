#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAgentTraceMcpServer } from "./server.js";

async function main(): Promise<void> {
  const { server, close } = createAgentTraceMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  let stopping = false;
  async function shutdown(): Promise<void> {
    if (stopping) return;
    stopping = true;
    try {
      await close();
    } finally {
      await server.close();
      process.exit(0);
    }
  }

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Agent Trace MCP server failed to start: ${message}\n`);
  process.exitCode = 1;
});
