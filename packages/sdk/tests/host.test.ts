import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentTrace } from "../src/sdk.js";
import { AgentTraceHostRuntime } from "../src/agent/host.js";
import type { AgentSessionStorage } from "../src/agent/runtime.js";
import { tools } from "../src/agent/tools/index.js";
import { createApp } from "../../../apps/server/src/app.js";
import { readHostToken } from "../../../apps/server/src/infra/database.js";

let directory: string;
let app: Awaited<ReturnType<typeof createApp>>;
let baseUrl: string;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-host-"));
  app = await createApp({ dataDir: directory, port: 0 });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterEach(async () => {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
});

function memoryStorage(): AgentSessionStorage & {
  entries(): Promise<{ key: string; value: unknown }[]>;
} {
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
    async entries() {
      return [...values.entries()].map(([key, value]) => ({ key, value }));
    },
  };
}

function tool(name: string) {
  const match = tools.find((entry) => entry.name === name);
  if (!match) throw new Error(`Unknown tool ${name}.`);
  return match;
}

describe("AgentTraceHostRuntime", () => {
  it("resolves Codex workspace candidates and closes observed sessions", async () => {
    const hostSdk = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const first = await hostSdk.workspaces.create({ name: "First workspace" });
    const second = await hostSdk.workspaces.create({ name: "Second workspace" });
    const firstPath = join(directory, "first");
    const secondPath = join(directory, "second");
    mkdirSync(firstPath);
    mkdirSync(secondPath);
    await hostSdk.bindings.create(first.id, firstPath);
    await hostSdk.bindings.create(second.id, secondPath);

    const agent = await hostSdk.actors.register({ name: "Host runtime" });
    const storage = memoryStorage();
    const host = new AgentTraceHostRuntime({
      options: { baseUrl, token: agent.token, autoSession: true },
      storage,
      integrationName: "Codex",
      locationPath: firstPath,
    });
    const signal = new AbortController().signal;

    const status = await host.execute(
      tool("context"),
      { action: "status" },
      { sessionKey: "thread-1", workspacePaths: [secondPath], signal },
    );
    expect(JSON.parse(status.content)).toMatchObject({
      workspace: { id: second.id, source: "binding" },
      integration: { name: "Codex", sessionKey: "thread-1" },
    });

    const board = await host.execute(
      tool("board"),
      { action: "create", title: "Second board" },
      { sessionKey: "thread-1", workspacePaths: [secondPath], signal },
    );
    expect(JSON.parse(board.content)).toMatchObject({ title: "Second board" });

    const [entry] = await storage.entries();
    const binding = entry?.value as { workspaceId: string; sessionId: string; sessionKey: string };
    expect(binding).toMatchObject({ workspaceId: second.id, sessionKey: "thread-1" });
    expect((await hostSdk.sessions.get(second.id, binding.sessionId)).endedAt).toBeNull();

    await host.close();
    expect((await hostSdk.sessions.get(second.id, binding.sessionId)).endedAt).not.toBeNull();
  });

  it("falls back to the host location and reports unbound candidates", async () => {
    const hostSdk = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await hostSdk.workspaces.create({ name: "Fallback workspace" });
    const boundPath = join(directory, "bound");
    const unboundPath = join(directory, "unbound");
    const missingPath = join(directory, "missing");
    mkdirSync(boundPath);
    mkdirSync(unboundPath);
    await hostSdk.bindings.create(workspace.id, boundPath);

    const agent = await hostSdk.actors.register({ name: "Fallback host" });
    const host = new AgentTraceHostRuntime({
      options: { baseUrl, token: agent.token, autoSession: true },
      storage: memoryStorage(),
      integrationName: "Codex",
      locationPath: boundPath,
    });
    const signal = new AbortController().signal;

    const boards = await host.execute(
      tool("board"),
      { action: "list" },
      { sessionKey: "thread-2", workspacePaths: [unboundPath], signal },
    );
    expect(JSON.parse(boards.content)).toMatchObject({ items: [] });

    const missing = new AgentTraceHostRuntime({
      options: { baseUrl, token: agent.token, autoSession: false },
      storage: memoryStorage(),
      integrationName: "Codex",
      locationPath: missingPath,
    });
    await expect(
      missing.execute(
        tool("board"),
        { action: "list" },
        { sessionKey: "thread-3", workspacePaths: [unboundPath], signal },
      ),
    ).rejects.toMatchObject({ metadata: { code: "WORKSPACE_NOT_BOUND" } });
  });
});
