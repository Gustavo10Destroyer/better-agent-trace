import { randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  AgentTraceHostRuntime,
  agentInstructions,
  describeError,
  tools,
  type AgentSessionStorage,
  type AnyToolDefinition,
} from "@agent-trace/sdk";
import { codexCallContext } from "./meta.js";
import { parseCodexOptions, type CodexOptions } from "./options.js";
import { createSessionStorage } from "./storage.js";

export interface CodexMcpServerOptions {
  options?: CodexOptions;
  env?: NodeJS.ProcessEnv;
  storage?: AgentSessionStorage;
  /** Forces one session key for every call instead of using Codex thread metadata. */
  sessionKey?: string;
}

export interface CodexMcpServer {
  server: Server;
  options: CodexOptions;
  close(): Promise<void>;
}

function inputSchemaFor(tool: AnyToolDefinition): Tool["inputSchema"] {
  const schema = z.toJSONSchema(tool.input, { io: "input", target: "draft-7" }) as Record<string, unknown>;
  delete schema.$schema;
  return { type: "object", ...schema } as Tool["inputSchema"];
}

function errorResult(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * Builds the MCP server that exposes the shared Agent Trace tools to Codex.
 * Codex sends the thread id in each tool call's `_meta`, so one server process
 * can keep independent Agent Trace sessions for concurrent threads.
 */
export function createAgentTraceMcpServer(input: CodexMcpServerOptions = {}): CodexMcpServer {
  const env = input.env ?? process.env;
  const options = input.options ?? parseCodexOptions(env);
  const storage = input.storage ?? createSessionStorage(options, env);
  const host = new AgentTraceHostRuntime({
    options,
    storage,
    integrationName: "Codex",
    locationPath: process.cwd(),
  });
  const fallbackSessionKey = input.sessionKey ?? options.sessionKey ?? randomUUID();

  const server = new Server(
    { name: "agent-trace", version: "0.1.0" },
    {
      capabilities: { tools: {} },
      instructions: agentInstructions,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputSchemaFor(tool),
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const tool = tools.find((entry) => entry.name === request.params.name);
    if (!tool) {
      return errorResult(`Unknown Agent Trace tool "${request.params.name}".`);
    }

    const meta = (request.params as { _meta?: unknown })._meta;
    const call = codexCallContext(meta, fallbackSessionKey, env, input.sessionKey);

    try {
      const output = await host.execute(tool, request.params.arguments ?? {}, {
        sessionKey: call.sessionKey,
        workspacePaths: call.workspacePaths,
        signal: extra.signal,
      });
      return { content: [{ type: "text", text: output.content }] };
    } catch (error) {
      return errorResult(describeError(error, options.baseUrl).message);
    }
  });

  return {
    server,
    options,
    close: () => host.close({ endSessions: false }),
  };
}
