import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tools } from "@agent-trace/sdk";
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
    expect(() => parsePluginOptions({ namespace: "not a namespace" })).toThrow(/namespace/);
  });

  it("registers every shared tool group in the configured namespace", async () => {
    const added: { name: string; input: unknown; options: unknown; execute: unknown }[] = [];
    const namespaces: { name: string; description: string }[] = [];
    const context = {
      options: { baseUrl: "http://127.0.0.1:4310" },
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
        description: expect.stringContaining("Kanban"),
      },
    ]);
    expect(added.map((tool) => tool.name)).toEqual(tools.map((tool) => tool.name));
    expect(added.every((tool) => tool.input !== undefined && typeof tool.execute === "function")).toBe(true);
    expect(added.every((tool) => tool.options !== undefined)).toBe(true);
    await cleanup?.();
  });

  it("translates shared domain failures into OpenCode tool errors", () => {
    const failure = toToolFailure(new Error("Agent Trace is unavailable."), "http://127.0.0.1:4310");
    expect(failure).toMatchObject({ message: "Agent Trace is unavailable." });
  });
});
