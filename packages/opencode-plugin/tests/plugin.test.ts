import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { EventEmitter, on } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentInstructions, AgentTrace, tools } from "@agent-trace/sdk";
import { connectAgent } from "../../test-support/src/connected-agent.js";
import { createApp } from "../../../apps/server/src/app.js";
import { readHostToken } from "../../../apps/server/src/infra/database.js";
import plugin from "../src/index.js";
import { toToolFailure } from "../src/errors.js";
import { parsePluginOptions } from "../src/options.js";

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
  directory = mkdtempSync(join(tmpdir(), "agent-trace-opencode-"));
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

describe("OpenCode adapter", () => {
  it("parses options with defaults and rejects bad namespaces", () => {
    const options = parsePluginOptions({ baseUrl: "http://127.0.0.1:4310", token: "at_agent_test" });
    expect(options.namespace).toBe("agent_trace");
    expect(options.autoSession).toBe(true);
    expect(options).toMatchObject({
      wake: false,
      wakeAttention: "addressed",
      wakeCooldownMs: 2_000,
      wakeRatePerMinute: 12,
      wakeMaxDepth: 2,
    });
    expect(() => parsePluginOptions({ namespace: "not a namespace" })).toThrow(/namespace/);
  });

  it("registers the shared tools and reports its loaded release without contacting Agent Trace", async () => {
    const added: {
      name: string;
      input: unknown;
      options: unknown;
      execute: (input: object) => Promise<{ content: string }>;
    }[] = [];
    const namespaces: { name: string; description: string }[] = [];
    const context = {
      options: { baseUrl: "http://127.0.0.1:1" },
      app: { version: "2.4.3" },
      location: { directory },
      storage: memoryStorage(),
      tool: {
        async transform(callback: (editor: unknown) => void) {
          callback({
            namespace(namespace: { name: string; description: string }) {
              namespaces.push(namespace);
            },
            add(tool: (typeof added)[number]) {
              added.push(tool);
            },
          });
          return { dispose: async () => {} };
        },
      },
      event: {
        async *subscribe() {
          yield* [] as never[];
        },
      },
    } as unknown as Parameters<typeof plugin.setup>[0];

    const cleanup = await plugin.setup(context);
    expect(namespaces).toEqual([
      {
        name: "agent_trace",
        description: agentInstructions,
      },
    ]);
    expect(added.map((tool) => tool.name)).toEqual(["version", ...tools.map((tool) => tool.name)]);
    expect(added.every((tool) => tool.input !== undefined && typeof tool.execute === "function")).toBe(true);
    expect(added.every((tool) => tool.options !== undefined)).toBe(true);
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      name: string;
      version: string;
    };
    const version = await added.find(({ name }) => name === "version")!.execute({});
    expect(JSON.parse(version.content)).toEqual({
      plugin: manifest.name,
      version: manifest.version,
      openCodeVersion: "2.4.3",
    });
    await cleanup?.();
  });

  it("translates shared domain failures into OpenCode tool errors", () => {
    const failure = toToolFailure(new Error("Agent Trace is unavailable."), "http://127.0.0.1:4310");
    expect(failure).toMatchObject({ message: "Agent Trace is unavailable." });
  });

  it("announces location presence before the first tool call and closes other workspace presence on deletion", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await host.workspaces.create({ name: "OpenCode presence" });
    const otherWorkspace = await host.workspaces.create({ name: "Tool workspace" });
    await host.bindings.create(workspace.id, directory);
    const agent = await host.actors.register({ name: "OpenCode" });
    let deleteFirstSession!: () => void;
    const sessionDeleted = new Promise<void>((resolve) => {
      deleteFirstSession = resolve;
    });
    type Execute = (
      input: { action: string; workspaceId?: string },
      call: { sessionID: string; signal: AbortSignal },
    ) => Promise<unknown>;
    const registered = new Map<string, Execute>();
    const context = {
      options: { baseUrl, token: agent.token, autoSession: false },
      location: { directory },
      storage: memoryStorage(),
      session: {
        async get() {
          return {};
        },
      },
      tool: {
        async transform(callback: (editor: unknown) => void) {
          callback({
            namespace() {},
            add(tool: { name: string; execute: Execute }) {
              registered.set(tool.name, tool.execute);
            },
          });
          return { dispose: async () => {} };
        },
      },
      event: {
        async *subscribe() {
          await sessionDeleted;
          yield { type: "session.deleted", data: { sessionID: "first" } };
        },
      },
    } as unknown as Parameters<typeof plugin.setup>[0];
    const cleanup = await plugin.setup(context);
    const list = registered.get("board")!;
    const signal = new AbortController().signal;
    try {
      await expect.poll(() => app.websocketServer.clients.size).toBe(1);
      expect((await host.sessions.list(workspace.id)).items).toEqual([]);

      await list({ action: "list", workspaceId: otherWorkspace.id }, { sessionID: "first", signal });
      await expect.poll(() => app.websocketServer.clients.size).toBe(2);
      deleteFirstSession();
      await expect.poll(() => app.websocketServer.clients.size).toBe(1);

      await list({ action: "list" }, { sessionID: "second", signal });
      await expect.poll(() => app.websocketServer.clients.size).toBe(1);
      await cleanup?.();
      await expect.poll(() => app.websocketServer.clients.size).toBe(0);
    } finally {
      deleteFirstSession();
      await cleanup?.();
      await app.close();
    }
  });

  it("shares a work session with nested subagents, resumes it after reload and ends it when the conversation is deleted", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await host.workspaces.create({ name: "OpenCode sessions" });
    const agent = await host.actors.register({ name: "OpenCode" });
    const storage = memoryStorage();
    const events = new EventEmitter();
    const parents = new Map([
      ["child", "root"],
      ["grandchild", "child"],
    ]);
    const registered = new Map<
      string,
      (input: unknown, call: { sessionID: string; signal: AbortSignal }) => Promise<{ content: string }>
    >();
    const context = {
      options: { baseUrl, token: agent.token, workspaceId: workspace.id },
      location: { directory },
      storage,
      session: {
        async get({ sessionID }: { sessionID: string }) {
          return { parentID: parents.get(sessionID) };
        },
      },
      tool: {
        async transform(callback: (editor: unknown) => void) {
          callback({
            namespace() {},
            add({ name, execute }: { name: string; execute: NonNullable<ReturnType<typeof registered.get>> }) {
              registered.set(name, execute);
            },
          });
          return { dispose: async () => registered.clear() };
        },
      },
      event: {
        async *subscribe({ signal }: { signal: AbortSignal }) {
          for await (const [sessionID] of on(events, "deleted", { signal }))
            yield { type: "session.deleted", data: { sessionID } };
        },
      },
    } as unknown as Parameters<typeof plugin.setup>[0];
    const signal = new AbortController().signal;
    const note = async (sessionID: string, title: string) => {
      const output = await registered.get("knowledge")!(
        { action: "note", kind: "discovery", title, body: "Reported from OpenCode." },
        { sessionID, signal },
      );
      return JSON.parse(output.content) as { sessionId: string };
    };
    const sessions = () => host.sessions.list(workspace.id, { actorId: agent.actor.id }).then(({ items }) => items);
    let cleanup = await plugin.setup(context);
    try {
      const [root, child] = await Promise.all([note("root", "Root note"), note("grandchild", "Nested note")]);
      expect(child.sessionId).toBe(root.sessionId);
      expect(await sessions()).toMatchObject([{ id: root.sessionId, state: "active" }]);
      await expect.poll(() => app.websocketServer.clients.size).toBe(1);

      await cleanup?.();
      await expect.poll(() => app.websocketServer.clients.size).toBe(0);
      expect(await sessions()).toMatchObject([{ id: root.sessionId, state: "active" }]);
      cleanup = await plugin.setup(context);
      expect((await note("child", "Note after reload")).sessionId).toBe(root.sessionId);
      const separate = await note("other-root", "Independent conversation");
      expect(separate.sessionId).not.toBe(root.sessionId);

      await cleanup?.();
      cleanup = await plugin.setup(context);
      events.emit("deleted", "child");
      events.emit("deleted", "root");
      await expect.poll(async () => (await host.sessions.get(workspace.id, root.sessionId)).state).toBe("ended");
      expect((await host.sessions.get(workspace.id, separate.sessionId)).state).toBe("active");
    } finally {
      await cleanup?.();
      await app.close();
    }
  });

  it("wakes an idle root conversation, steers an active one and marks inbox context available", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await host.workspaces.create({ name: "OpenCode wake" });
    const sender = await host.actors.register({ name: "Wake sender" });
    const recipient = await host.actors.register({ name: "Wake recipient" });
    const senderSdk = new AgentTrace({ baseUrl, token: sender.token });
    await senderSdk.ready();
    const recipientSdk = new AgentTrace({ baseUrl, token: recipient.token });
    await recipientSdk.ready();
    const stopSender = await connectAgent(senderSdk.client, workspace.id);
    const room = await senderSdk.channels.create(workspace.id, {
      kind: "direct",
      participantId: recipient.actor.id,
    });

    const events = new EventEmitter();
    const prompts: { sessionID: string; text: string; delivery: string; resume?: boolean; metadata?: unknown }[] = [];
    let idleHook: ((input: { sessionID: string }) => Promise<void> | void) | undefined;
    const registered = new Map<
      string,
      (input: unknown, call: { sessionID: string; signal: AbortSignal }) => Promise<{ content: string }>
    >();
    const context = {
      options: {
        baseUrl,
        token: recipient.token,
        workspaceId: workspace.id,
        wake: true,
        wakeCooldownMs: 0,
        wakeRatePerMinute: 20,
      },
      app: { version: "2.4.3" },
      location: { directory },
      storage: memoryStorage(),
      session: {
        async get() {
          return {};
        },
        async prompt(input: (typeof prompts)[number]) {
          prompts.push(input);
          return {};
        },
        async hook(_name: string, callback: typeof idleHook) {
          idleHook = callback;
          return { dispose: async () => {} };
        },
      },
      tool: {
        async transform(callback: (editor: unknown) => void) {
          callback({
            namespace() {},
            add({ name, execute }: { name: string; execute: NonNullable<ReturnType<typeof registered.get>> }) {
              registered.set(name, execute);
            },
          });
          return { dispose: async () => registered.clear() };
        },
      },
      event: {
        async *subscribe({ signal }: { signal: AbortSignal }) {
          for await (const [event] of on(events, "event", { signal })) yield event;
        },
      },
    } as unknown as Parameters<typeof plugin.setup>[0];
    const call = { sessionID: "root", signal: new AbortController().signal };
    const cleanup = await plugin.setup(context);
    const version = async () =>
      JSON.parse((await registered.get("version")!({}, call)).content) as {
        wake?: { workspaces: number; sessions: number; activeSessions: number; audit: { outcome: string }[] };
      };
    try {
      const started = JSON.parse(
        (await registered.get("context")!({ action: "session_start", workspaceId: workspace.id }, call)).content,
      ) as { id: string };
      expect(started.id).toEqual(expect.any(String));
      await expect.poll(async () => (await version()).wake?.workspaces).toBe(1);

      events.emit("event", { type: "session.idle", data: { sessionID: "root" } });
      await expect.poll(async () => (await version()).wake?.activeSessions).toBe(0);

      const first = await senderSdk.messages.send(workspace.id, room.id, {
        markdown: "Idle wake body that must stay out of the prompt.",
      });
      await expect.poll(() => prompts.length).toBe(1);
      expect(prompts[0]).toMatchObject({
        sessionID: "root",
        delivery: "queue",
        resume: true,
        metadata: { agentTrace: { reason: "direct_message", type: "inbox.changed" } },
      });
      expect(prompts[0]!.text).not.toContain(first.markdown);
      expect(prompts[0]!.text).not.toContain(room.id);
      await expect
        .poll(async () => (await recipientSdk.messages.inbox(workspace.id)).items[0]?.stage)
        .toBe("context_available");

      events.emit("event", { type: "session.execution.started", data: { sessionID: "root" } });
      await expect.poll(async () => (await version()).wake?.activeSessions).toBe(1);
      await idleHook!({ sessionID: "root" });
      await expect.poll(async () => (await version()).wake?.activeSessions).toBe(0);
      events.emit("event", { type: "session.execution.started", data: { sessionID: "root" } });
      await expect.poll(async () => (await version()).wake?.activeSessions).toBe(1);

      await senderSdk.messages.send(workspace.id, room.id, { markdown: "Steer body." });
      await expect.poll(() => prompts.length).toBe(2);
      expect(prompts[1]).toMatchObject({ sessionID: "root", delivery: "steer" });
      expect(prompts[1]).not.toHaveProperty("resume");
      expect((await version()).wake?.audit.at(-1)).toMatchObject({ outcome: "woken" });
    } finally {
      await cleanup?.();
      stopSender();
      await app.close();
    }
  });

  it("reports pull delivery when the OpenCode release cannot resume an idle session", async () => {
    const app = await createApp({ dataDir: directory, port: 0 });
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
    const workspace = await host.workspaces.create({ name: "OpenCode old release" });
    const recipient = await host.actors.register({ name: "Old OpenCode" });
    const registered = new Map<
      string,
      (input: unknown, call: { sessionID: string; signal: AbortSignal }) => Promise<{ content: string }>
    >();
    const context = {
      options: { baseUrl, token: recipient.token, workspaceId: workspace.id, wake: true },
      app: { version: "2.3.9" },
      location: { directory },
      storage: memoryStorage(),
      session: {
        async get() {
          return {};
        },
      },
      tool: {
        async transform(callback: (editor: unknown) => void) {
          callback({
            namespace() {},
            add({ name, execute }: { name: string; execute: NonNullable<ReturnType<typeof registered.get>> }) {
              registered.set(name, execute);
            },
          });
          return { dispose: async () => registered.clear() };
        },
      },
      event: {
        async *subscribe() {
          yield* [] as never[];
        },
      },
    } as unknown as Parameters<typeof plugin.setup>[0];
    const cleanup = await plugin.setup(context);
    try {
      const status = JSON.parse(
        (
          await registered.get("context")!(
            { action: "status", workspaceId: workspace.id },
            { sessionID: "root", signal: new AbortController().signal },
          )
        ).content,
      ) as {
        integration: {
          coordination: {
            integration: { name: string; version?: string };
            messageDelivery: string;
            liveModelNotifications: boolean;
            wakesIdleAgents: boolean;
            wake: unknown;
          };
        };
      };
      expect(status.integration.coordination).toMatchObject({
        integration: { name: "OpenCode", version: "2.3.9" },
        messageDelivery: "inbox_pull",
        liveModelNotifications: false,
        wakesIdleAgents: false,
        wake: null,
      });
      const version = JSON.parse(
        (await registered.get("version")!({}, { sessionID: "root", signal: new AbortController().signal })).content,
      ) as { wake?: unknown };
      expect(version.wake).toBeUndefined();
    } finally {
      await cleanup?.();
      await app.close();
    }
  });
});
