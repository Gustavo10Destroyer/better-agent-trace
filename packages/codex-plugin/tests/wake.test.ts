import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { AgentTrace } from "@agent-trace/sdk";
import { createApp } from "../../../apps/server/src/app.js";
import { readHostToken } from "../../../apps/server/src/infra/database.js";
import { connectAgent } from "../../test-support/src/connected-agent.js";
import { CodexAppServerTransport, CodexExecResumeTransport } from "../src/wake.js";
import { createAgentTraceMcpServer } from "../src/server.js";
import { codexOptionsSchema } from "../src/options.js";
import { FakeCodexAppServer, turnText } from "./app-server-double.js";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-codex-wake-"));
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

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

/** Creates an executable Codex double that logs resume invocations. */
function fakeCodexExecutable(): string {
  const path = join(directory, "codex");
  writeFileSync(
    path,
    [
      "#!/usr/bin/env node",
      'const { appendFileSync } = require("node:fs");',
      "const args = process.argv.slice(2);",
      'if (args[0] === "--version") { console.log("codex-cli 0.174.0"); process.exit(0); }',
      "appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({",
      "  args,",
      "  wake: process.env.AGENT_TRACE_WAKE,",
      "  cwd: process.cwd(),",
      '}) + "\\n");',
      "setTimeout(() => process.exit(0), 800);",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  chmodSync(path, 0o755);
  expect(readFileSync(path, "utf8")).toContain("FAKE_CODEX_LOG");
  return path;
}

describe("Codex App Server wake transport", () => {
  it("starts an idle turn and steers the active turn without carrying content", async () => {
    const socketPath = join(directory, "app-server.sock");
    const fake = await FakeCodexAppServer.start(socketPath);
    const transport = new CodexAppServerTransport({
      binary: "codex",
      socketPath,
      autoStartDaemon: false,
    });
    try {
      await transport.connect();
      await transport.send("thread-1", "Agent Trace: a direct message is waiting.", { cwd: directory });
      const [start] = fake.turnStartCalls();
      expect(start?.params).toMatchObject({ threadId: "thread-1", cwd: directory });
      expect(turnText(start!)).toBe("Agent Trace: a direct message is waiting.");
      expect(transport.activeTurn("thread-1")).toBe("turn-1");

      await transport.send("thread-1", "Agent Trace: a task was delegated to you.");
      const [steer] = fake.turnSteerCalls();
      expect(steer?.params).toMatchObject({ threadId: "thread-1", expectedTurnId: "turn-1" });
      expect(turnText(steer!)).toBe("Agent Trace: a task was delegated to you.");

      fake.complete("thread-1");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(transport.activeTurn("thread-1")).toBeUndefined();
      await transport.send("thread-1", "Agent Trace: a message mentions you.");
      expect(fake.turnStartCalls()).toHaveLength(2);
    } finally {
      await transport.close();
      await fake.close();
    }
  });
});

describe("Codex exec resume fallback", () => {
  it("resumes an idle thread with wake disabled in the child environment", async () => {
    const logPath = join(directory, "exec.log");
    const binary = fakeCodexExecutable();
    const transport = new CodexExecResumeTransport({
      binary,
      env: { ...process.env, FAKE_CODEX_LOG: logPath },
      startupGraceMs: 150,
    });
    try {
      await transport.connect();
      await transport.send("thread-exec", "Agent Trace: a direct message is waiting.", { cwd: directory });
      const entries = readFileSync(logPath, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { args: string[]; wake?: string; cwd: string });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        args: ["exec", "resume", "thread-exec", "Agent Trace: a direct message is waiting.", "--skip-git-repo-check"],
        wake: "0",
        cwd: directory,
      });
    } finally {
      await transport.close();
    }
  });
});

describe("Codex wake coordinator", () => {
  it("wakes an idle thread through the App Server and marks inbox context available", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await host.workspaces.create({ name: "Codex wake" });
    const sender = await host.actors.register({ name: "Codex sender" });
    const recipient = await host.actors.register({ name: "Codex recipient" });
    const senderSdk = new AgentTrace({ baseUrl, token: sender.token });
    await senderSdk.ready();
    const room = await senderSdk.channels.create(workspace.id, {
      kind: "direct",
      participantId: recipient.actor.id,
    });

    const socketPath = join(directory, "wake-app-server.sock");
    const fake = await FakeCodexAppServer.start(socketPath);
    const server = createAgentTraceMcpServer({
      options: codexOptionsSchema.parse({
        baseUrl,
        token: recipient.token,
        workspaceId: workspace.id,
        wake: true,
        wakeTransport: "app_server",
        appServerSocket: socketPath,
        wakeCooldownMs: 0,
        wakeRatePerMinute: 20,
      }),
      env: {},
      storage: memoryStorage(),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "codex-wake-test", version: "0.1.0" });
    await Promise.all([server.server.connect(serverTransport), client.connect(clientTransport)]);
    const meta = {
      threadId: "thread-wake",
      "x-codex-turn-metadata": { workspaces: { [directory]: {} } },
    };
    const stopSender = await connectAgent(senderSdk.client, workspace.id);

    try {
      const statusResult = await client.callTool({
        name: "context",
        arguments: { action: "status" },
        _meta: meta,
      });
      const status = JSON.parse(text(statusResult as CallToolResult)) as {
        integration: {
          coordination: {
            messageDelivery: string;
            liveModelNotifications: boolean;
            wakesIdleAgents: boolean;
            wake: { transport: string };
          };
        };
      };
      expect(status.integration.coordination).toMatchObject({
        messageDelivery: "push",
        liveModelNotifications: true,
        wakesIdleAgents: true,
        wake: { transport: "codex_app_server" },
      });
      expect(server.wake?.status()).toMatchObject({
        transport: "codex_app_server",
        workspaces: 1,
        threads: 1,
      });

      const sent = await senderSdk.messages.send(workspace.id, room.id, {
        markdown: "Private wake body that must not reach the App Server.",
      });
      await expect.poll(() => fake.turnStartCalls().length).toBe(1);
      const start = fake.turnStartCalls()[0]!;
      expect(start.params).toMatchObject({ threadId: "thread-wake", cwd: directory });
      expect(turnText(start)).toContain("Agent Trace:");
      expect(turnText(start)).not.toContain(sent.markdown);
      expect(turnText(start)).not.toContain(room.id);

      const recipientSdk = new AgentTrace({ baseUrl, token: recipient.token });
      await recipientSdk.ready();
      await expect
        .poll(async () => (await recipientSdk.messages.inbox(workspace.id)).items[0]?.stage)
        .toBe("context_available");

      await senderSdk.messages.send(workspace.id, room.id, { markdown: "Second private body." });
      await expect.poll(() => fake.turnSteerCalls().length).toBe(1);
      expect(fake.turnSteerCalls()[0]?.params).toMatchObject({
        threadId: "thread-wake",
        expectedTurnId: "turn-1",
      });
    } finally {
      stopSender();
      await client.close();
      await server.close();
      await server.server.close();
      await fake.close();
      await app.close();
    }
  });

  it("falls back to exec resume when the App Server socket is unavailable", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await host.workspaces.create({ name: "Codex fallback" });
    const sender = await host.actors.register({ name: "Fallback sender" });
    const recipient = await host.actors.register({ name: "Fallback recipient" });
    const senderSdk = new AgentTrace({ baseUrl, token: sender.token });
    await senderSdk.ready();
    const room = await senderSdk.channels.create(workspace.id, {
      kind: "direct",
      participantId: recipient.actor.id,
    });
    const logPath = join(directory, "fallback.log");
    const binary = fakeCodexExecutable();
    const server = createAgentTraceMcpServer({
      options: codexOptionsSchema.parse({
        baseUrl,
        token: recipient.token,
        workspaceId: workspace.id,
        wake: true,
        wakeTransport: "auto",
        appServerSocket: join(directory, "missing-app-server.sock"),
        codexBinary: binary,
        wakeCooldownMs: 0,
      }),
      env: { FAKE_CODEX_LOG: logPath },
      storage: memoryStorage(),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "codex-fallback-test", version: "0.1.0" });
    await Promise.all([server.server.connect(serverTransport), client.connect(clientTransport)]);
    const meta = {
      threadId: "thread-fallback",
      "x-codex-turn-metadata": { workspaces: { [directory]: {} } },
    };
    const stopSender = await connectAgent(senderSdk.client, workspace.id);

    try {
      const statusResult = await client.callTool({
        name: "context",
        arguments: { action: "status" },
        _meta: meta,
      });
      const status = JSON.parse(text(statusResult as CallToolResult)) as {
        integration: { coordination: { wake: { transport: string } | null } };
      };
      expect(status.integration.coordination.wake).toMatchObject({ transport: "codex_exec_resume" });

      await senderSdk.messages.send(workspace.id, room.id, { markdown: "Fallback private body." });
      await expect
        .poll(() => {
          try {
            return readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).length;
          } catch {
            return 0;
          }
        })
        .toBe(1);
      const entry = JSON.parse(readFileSync(logPath, "utf8").trim()) as {
        args: string[];
        wake?: string;
        cwd: string;
      };
      expect(entry.args.slice(0, 4)).toEqual([
        "exec",
        "resume",
        "thread-fallback",
        expect.stringContaining("Agent Trace:"),
      ]);
      expect(entry.args.join(" ")).not.toContain("Fallback private body.");
      expect(entry.wake).toBe("0");
      expect(entry.cwd).toBe(directory);
    } finally {
      stopSender();
      await client.close();
      await server.close();
      await server.server.close();
      await app.close();
    }
  });
});
