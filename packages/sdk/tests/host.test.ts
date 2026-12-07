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
      integration: {
        name: "Codex",
        sessionKey: "thread-1",
        coordination: {
          messageDelivery: "inbox_pull",
          sessionRecovery: "context_tool",
          liveModelNotifications: false,
          wakesIdleAgents: false,
        },
      },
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

    const agentSdk = await AgentTrace.connect({ baseUrl, token: agent.token });
    const current = await agentSdk.sessions.get(second.id, binding.sessionId);
    await agentSdk.sessions.end(second.id, current.id, current.revision);
    await host.execute(
      tool("board"),
      { action: "create", title: "After session ended" },
      { sessionKey: "thread-1", workspacePaths: [secondPath], signal },
    );
    const reopened = (await hostSdk.sessions.list(second.id, { actorId: agent.actor.id, state: "active" })).items;
    expect(reopened).toHaveLength(1);
    expect(reopened[0]?.id).not.toBe(current.id);

    await host.close();
    expect((await hostSdk.sessions.get(second.id, reopened[0]!.id)).endedAt).not.toBeNull();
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
    await host.close();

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
    await missing.close();
  });

  it("shares live presence across host sessions, reconnects, and releases each workspace independently", async () => {
    const hostSdk = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const first = await hostSdk.workspaces.create({ name: "First workspace" });
    const second = await hostSdk.workspaces.create({ name: "Second workspace" });
    const agent = await hostSdk.actors.register({ name: "Agent presence" });
    const host = new AgentTraceHostRuntime({
      options: { baseUrl, token: agent.token, autoSession: false },
      storage: memoryStorage(),
      integrationName: "Test host",
      locationPath: directory,
    });
    const connected = new Map<string, boolean>();
    const stop = await Promise.all(
      [first.id, second.id].map(async (workspaceId) =>
        hostSdk.client.watchWorkspace(workspaceId, {
          after: (await hostSdk.client.workspaceCursor(workspaceId)).sequence,
          onEvents: () => {},
          onReset: async () => (await hostSdk.client.workspaceCursor(workspaceId)).sequence,
          onPresence: (actors) =>
            connected.set(
              workspaceId,
              actors.some(({ id }) => id === agent.actor.id),
            ),
        }),
      ),
    );
    const signal = new AbortController().signal;
    const list = (workspaceId: string, sessionKey: string) =>
      host.execute(tool("board"), { action: "list", workspaceId }, { sessionKey, signal });

    try {
      await expect.poll(() => connected.size).toBe(2);
      const monitors = new Set(app.websocketServer.clients);
      await Promise.all([list(first.id, "one"), list(first.id, "two"), list(first.id, "one")]);
      await expect.poll(() => connected.get(first.id)).toBe(true);
      expect(connected.get(second.id)).toBe(false);
      expect(app.websocketServer.clients.size).toBe(3);
      expect((await hostSdk.sessions.list(first.id, { actorId: agent.actor.id })).items).toEqual([]);

      const incoming = [...app.websocketServer.clients].find((socket) => !monitors.has(socket))!;
      incoming.terminate();
      await expect.poll(() => connected.get(first.id), { interval: 25 }).toBe(false);
      await expect.poll(() => connected.get(first.id)).toBe(true);
      expect(app.websocketServer.clients.size).toBe(3);

      await list(second.id, "one");
      await expect.poll(() => connected.get(second.id)).toBe(true);
      await host.closeSession("one");
      await expect.poll(() => connected.get(second.id)).toBe(false);
      expect(connected.get(first.id)).toBe(true);
      await host.close();
      await expect.poll(() => connected.get(first.id)).toBe(false);
      expect(app.websocketServer.clients.size).toBe(2);
    } finally {
      await host.close();
      for (const unsubscribe of stop) unsubscribe();
    }
  });
});
