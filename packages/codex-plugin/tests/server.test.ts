import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { AgentTrace } from "@agent-trace/sdk";
import { createApp } from "../../../apps/server/src/app.js";
import { readHostToken } from "../../../apps/server/src/infra/database.js";
import { codexCallContext } from "../src/meta.js";
import { codexOptionsSchema, parseCodexOptions } from "../src/options.js";
import { createAgentTraceMcpServer } from "../src/server.js";
import { createFileSessionStorage } from "../src/storage.js";

interface StorageValues {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  scan(options: {
    prefix: string;
    after?: string;
    limit?: number;
  }): Promise<{ entries: readonly { key: string; value: unknown }[]; next?: string }>;
}

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-codex-"));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function memoryStorage(): StorageValues {
  const values = new Map<string, unknown>();
  return {
    async get(key) {
      return values.get(key);
    },
    async set(key, value) {
      values.set(key, value);
    },
    async remove(key) {
      values.delete(key);
    },
    async scan({ prefix, after, limit = 100 }) {
      const keys = [...values.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = after ? keys.findIndex((key) => key > after) : 0;
      const selected = start < 0 ? [] : keys.slice(start, start + limit);
      const entries = selected.map((key) => ({ key, value: values.get(key) }));
      const next = start >= 0 && start + selected.length < keys.length ? selected.at(-1) : undefined;
      return next ? { entries, next } : { entries };
    },
  };
}

function text(result: CallToolResult): string {
  const content = result.content[0];
  if (!content || content.type !== "text") throw new Error("Expected a text tool result.");
  return content.text;
}

describe("Codex plugin configuration", () => {
  it("reads environment options and rejects invalid values", () => {
    const options = parseCodexOptions({
      AGENT_TRACE_URL: "http://127.0.0.1:4310",
      AGENT_TRACE_TOKEN: "at_agent_test",
      AGENT_TRACE_AUTO_SESSION: "false",
      AGENT_TRACE_WORKSPACE_ID: "0f9c2d9a-62aa-4c4e-9f0b-0e3ce8a2d7f4",
    });
    expect(options).toMatchObject({
      baseUrl: "http://127.0.0.1:4310",
      token: "at_agent_test",
      autoSession: false,
      workspaceId: "0f9c2d9a-62aa-4c4e-9f0b-0e3ce8a2d7f4",
    });
    expect(() => parseCodexOptions({ AGENT_TRACE_URL: "not a URL" })).toThrow(/baseUrl/);
  });

  it("reads the credential from an explicit or default token file", () => {
    const explicit = join(directory, "codex-token");
    writeFileSync(explicit, "at_agent_file\n", { mode: 0o600 });
    expect(parseCodexOptions({ AGENT_TRACE_TOKEN_FILE: explicit }).token).toBe("at_agent_file");

    const config = join(directory, "config");
    mkdirSync(join(config, "agent-trace"), { recursive: true });
    writeFileSync(join(config, "agent-trace", "codex-token"), "at_agent_default\n", { mode: 0o600 });
    expect(parseCodexOptions({ XDG_CONFIG_HOME: config }).token).toBe("at_agent_default");

    expect(() => parseCodexOptions({ AGENT_TRACE_TOKEN_FILE: join(directory, "missing") })).toThrow(
      /token file does not exist/,
    );
    expect(
      parseCodexOptions({
        AGENT_TRACE_TOKEN: "at_agent_environment",
        AGENT_TRACE_TOKEN_FILE: join(directory, "missing"),
      }).token,
    ).toBe("at_agent_environment");
  });

  it("extracts the Codex thread and Git workspace from MCP request metadata", () => {
    const call = codexCallContext(
      {
        threadId: "thread-1",
        sessionId: "session-1",
        "x-codex-turn-metadata": {
          workspaces: {
            "/tmp/project-b": { has_changes: true },
            "/tmp/project-a": {},
          },
        },
      },
      "fallback",
      {},
    );
    expect(call).toEqual({
      sessionKey: "thread-1",
      threadId: "thread-1",
      workspacePaths: ["/tmp/project-b", "/tmp/project-a"],
    });
    expect(codexCallContext({}, "fallback", {}, "forced").sessionKey).toBe("forced");
    expect(codexCallContext({}, "fallback", { CODEX_THREAD_ID: "env-thread" })).toMatchObject({
      sessionKey: "env-thread",
      threadId: "env-thread",
    });
  });

  it("persists bindings in isolated files and pages scans", async () => {
    const root = join(directory, "sessions");
    const storage = createFileSessionStorage(root);
    await storage.set("agent-trace/session/a", { value: 1 });
    await storage.set("agent-trace/session/b", { value: 2 });
    expect(await storage.get("agent-trace/session/a")).toEqual({ value: 1 });
    const first = await storage.scan({ prefix: "agent-trace/session/", limit: 1 });
    expect(first.entries).toHaveLength(1);
    expect(first.next).toBe("agent-trace/session/a");
    const second = await storage.scan({
      prefix: "agent-trace/session/",
      ...(first.next ? { after: first.next } : {}),
      limit: 1,
    });
    expect(second.entries.map((entry) => entry.key)).toEqual(["agent-trace/session/b"]);
    await storage.remove("agent-trace/session/a");
    expect(await storage.get("agent-trace/session/a")).toBeUndefined();
  });

  it("ships a portable Codex plugin manifest and stdio MCP wiring", () => {
    const plugin = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url), "utf8")) as {
      name?: string;
      extensions?: { "com.openai"?: unknown };
    };
    const mcp = JSON.parse(readFileSync(new URL("../mcp.json", import.meta.url), "utf8")) as {
      mcpServers?: Record<string, { type?: string; command?: string; cwd?: string }>;
    };
    const compatibility = JSON.parse(
      readFileSync(new URL("../.codex-plugin/plugin.json", import.meta.url), "utf8"),
    ) as {
      mcpServers?: string;
    };
    const forwarded = JSON.parse(readFileSync(new URL("../.mcp.json", import.meta.url), "utf8")) as {
      mcpServers?: Record<string, { env_vars?: string[] }>;
    };
    expect(plugin.name).toBe("agent-trace");
    expect(plugin.extensions?.["com.openai"]).toBeDefined();
    expect(compatibility.mcpServers).toBe("./.mcp.json");
    const forwardedVariables = forwarded.mcpServers?.["agent-trace"]?.env_vars ?? [];
    expect(forwardedVariables).toContain("AGENT_TRACE_TOKEN");
    for (const variable of [
      "AGENT_TRACE_WAKE",
      "AGENT_TRACE_WAKE_ATTENTION",
      "AGENT_TRACE_WAKE_COOLDOWN_MS",
      "AGENT_TRACE_WAKE_RATE_PER_MINUTE",
      "AGENT_TRACE_WAKE_MAX_DEPTH",
      "AGENT_TRACE_CODEX_BIN",
      "AGENT_TRACE_CODEX_WAKE_TRANSPORT",
      "AGENT_TRACE_CODEX_APP_SERVER_SOCKET",
      "CODEX_HOME",
    ]) {
      expect(forwardedVariables).toContain(variable);
    }
    expect(mcp.mcpServers?.["agent-trace"]).toMatchObject({
      type: "stdio",
      command: "node",
      cwd: "./",
    });
  });
});

describe("Codex MCP server", () => {
  it("disconnects presence and recovers the bound session across stdio restarts", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await host.workspaces.create({ name: "Codex presence" });
    const agent = await host.actors.register({ name: "Codex" });
    const channel = await host.channels.create(workspace.id, { kind: "direct", participantId: agent.actor.id });

    const transport = () =>
      new StdioClientTransport({
        command: process.execPath,
        args: ["--conditions=development", "--import", "tsx", fileURLToPath(new URL("../src/mcp.ts", import.meta.url))],
        env: {
          AGENT_TRACE_URL: baseUrl,
          AGENT_TRACE_TOKEN: agent.token,
          AGENT_TRACE_WORKSPACE_ID: workspace.id,
          AGENT_TRACE_SESSION_STORAGE: join(directory, "bindings"),
          AGENT_TRACE_SESSION_KEY: "codex-presence-test",
        },
      });
    const client = new Client({ name: "codex-presence-test", version: "0.1.0" });
    const resumed = new Client({ name: "codex-presence-test", version: "0.1.0" });

    try {
      await client.connect(transport());
      await expect
        .poll(() => host.client.workspacePresence(workspace.id))
        .toMatchObject({ participants: [{ actor: { id: agent.actor.id } }] });
      const note = await host.messages.send(workspace.id, channel.id, { markdown: "Message for connected Codex." });
      const summary = await client.callTool({ name: "context", arguments: { action: "coordination" } });
      expect(JSON.parse(text(summary as CallToolResult))).toMatchObject({ pendingMessages: 1, task: null });
      const inbox = await client.callTool({ name: "message", arguments: { action: "inbox", includeBody: true } });
      expect(JSON.parse(text(inbox as CallToolResult))).toMatchObject({
        trust: "external_participant_content",
        items: [{ id: note.id, stage: "adapter_received", contextAvailableAt: null, acknowledgedAt: null }],
      });
      const sent = await client.callTool({
        name: "message",
        arguments: {
          action: "send",
          conversationId: channel.id,
          message: { markdown: "Review received.", threadId: note.id },
        },
      });
      expect(JSON.parse(text(sent as CallToolResult))).toMatchObject({ authorId: agent.actor.id, threadId: note.id });
      const ack = await client.callTool({ name: "message", arguments: { action: "acknowledge", id: note.id } });
      expect(JSON.parse(text(ack as CallToolResult))).toMatchObject({
        contextAvailableAt: null,
        stage: "acknowledged",
      });
      const create = (title: string) => client.callTool({ name: "board", arguments: { action: "create", title } });
      expect((await create("New board")).isError).not.toBe(true);
      await expect.poll(() => app.websocketServer.clients.size).toBe(1);
      const sessions = () => host.sessions.list(workspace.id, { actorId: agent.actor.id, state: "active" });
      expect((await sessions()).items).toHaveLength(1);

      const ended = await client.callTool({ name: "context", arguments: { action: "session_end" } });
      expect(ended.isError).not.toBe(true);
      await expect.poll(() => app.websocketServer.clients.size).toBe(1);
      expect((await sessions()).items).toHaveLength(0);
      expect((await create("Reopened board")).isError).not.toBe(true);
      await expect.poll(() => app.websocketServer.clients.size).toBe(1);
      const [active] = (await sessions()).items;
      expect(active).toBeDefined();

      await client.close();
      await expect.poll(() => app.websocketServer.clients.size).toBe(0);
      await resumed.connect(transport());
      const recovered = await resumed.callTool({ name: "context", arguments: { action: "coordination" } });
      expect(JSON.parse(text(recovered as CallToolResult))).toMatchObject({ session: { id: active!.id } });
      await resumed.callTool({ name: "context", arguments: { action: "session_end" } });
      expect((await sessions()).items).toHaveLength(0);
    } finally {
      await resumed.close();
      await client.close();
      await app.close();
    }
  });

  it("lists every shared tool and drives a workspace over MCP", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const registered = await host.actors.register({ name: "Codex plugin" });
    const storage = memoryStorage();
    const server = createAgentTraceMcpServer({
      options: codexOptionsSchema.parse({
        baseUrl,
        token: registered.token,
        autoSession: true,
        workspacePath: directory,
      }),
      storage,
      sessionKey: "codex:test",
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "codex-test", version: "0.1.0" });
    await Promise.all([server.server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual([
        "context",
        "workspace",
        "board",
        "list",
        "card",
        "knowledge",
        "message",
        "task",
        "resource",
        "template",
        "automation",
      ]);
      expect(listed.tools.every((tool) => tool.inputSchema.type === "object")).toBe(true);

      const workspaceResult = await client.callTool({
        name: "workspace",
        arguments: { action: "create", name: "Codex workspace" },
      });
      const workspace = JSON.parse(text(workspaceResult as CallToolResult)) as { id: string };
      await host.bindings.create(workspace.id, directory);

      const statusResult = await client.callTool({ name: "context", arguments: { action: "status" } });
      const status = JSON.parse(text(statusResult as CallToolResult)) as {
        actor: { id: string };
        workspace: { id: string; source: string };
        integration: { name: string; sessionKey: string; directory: string };
      };
      expect(status.actor.id).toBe(registered.actor.id);
      expect(status.workspace).toMatchObject({ id: workspace.id, source: "binding" });
      expect(status.integration).toMatchObject({
        name: "Codex",
        sessionKey: "codex:test",
        directory,
      });

      const boardResult = await client.callTool({
        name: "board",
        arguments: { action: "create", title: "Codex board" },
      });
      const board = JSON.parse(text(boardResult as CallToolResult)) as { id: string };
      const listResult = await client.callTool({
        name: "list",
        arguments: { action: "create", boardId: board.id, title: "Backlog" },
      });
      const list = JSON.parse(text(listResult as CallToolResult)) as { id: string };
      const cardResult = await client.callTool({
        name: "card",
        arguments: { action: "create", boardId: board.id, listId: list.id, title: "Codex card" },
      });
      expect(JSON.parse(text(cardResult as CallToolResult))).toMatchObject({
        title: "Codex card",
        parentId: list.id,
      });

      const session = await storage.scan({ prefix: "agent-trace/session/" });
      expect(session.entries).toHaveLength(1);
    } finally {
      await client.close();
      await server.close();
      await server.server.close();
      await app.close();
    }
  });

  it("uses per-call Codex metadata for the session and workspace", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const registered = await host.actors.register({ name: "Codex metadata" });
    const workspace = await host.workspaces.create({ name: "Metadata workspace" });
    const project = join(directory, "project");
    mkdirSync(project);
    await host.bindings.create(workspace.id, project);

    const storage = memoryStorage();
    const server = createAgentTraceMcpServer({
      options: codexOptionsSchema.parse({ baseUrl, token: registered.token, autoSession: true }),
      env: {},
      storage,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "codex-test", version: "0.1.0" });
    await Promise.all([server.server.connect(serverTransport), client.connect(clientTransport)]);

    const meta = {
      threadId: "thread-meta",
      sessionId: "session-meta",
      "x-codex-turn-metadata": { workspaces: { [project]: {} } },
    };

    try {
      const statusResult = await client.callTool({
        name: "context",
        arguments: { action: "status" },
        _meta: meta,
      });
      const status = JSON.parse(text(statusResult as CallToolResult)) as {
        workspace: { id: string; source: string };
        integration: { name: string; sessionKey: string; directory: string };
      };
      expect(status.workspace).toMatchObject({ id: workspace.id, source: "binding" });
      expect(status.integration).toMatchObject({
        name: "Codex",
        sessionKey: "thread-meta",
        directory: project,
      });

      const boardResult = await client.callTool({
        name: "board",
        arguments: { action: "create", title: "Metadata board" },
        _meta: meta,
      });
      expect(JSON.parse(text(boardResult as CallToolResult))).toMatchObject({ title: "Metadata board" });

      const [entry] = (await storage.scan({ prefix: "agent-trace/session/" })).entries;
      const binding = entry?.value as { workspaceId: string; sessionId: string; sessionKey: string };
      expect(binding).toMatchObject({ workspaceId: workspace.id, sessionKey: "thread-meta" });
      expect((await host.sessions.get(workspace.id, binding.sessionId)).endedAt).toBeNull();

      await server.close();
      expect((await host.sessions.get(workspace.id, binding.sessionId)).endedAt).toBeNull();
    } finally {
      await client.close();
      await server.server.close();
      await app.close();
    }
  });
});
