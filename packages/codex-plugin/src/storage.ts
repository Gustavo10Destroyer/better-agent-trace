import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentSessionStorage } from "@agent-trace/sdk";
import type { CodexOptions } from "./options.js";

interface StoredEntry {
  key: string;
  value: unknown;
}

function filename(key: string): string {
  return `${createHash("sha256").update(key).digest("hex")}.json`;
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "ENOENT"
  );
}

/** Defaults to Codex's isolated plugin data root, then a per-user cache directory. */
export function sessionStoragePath(options: CodexOptions, env: NodeJS.ProcessEnv = process.env): string {
  if (options.sessionStoragePath) return options.sessionStoragePath;
  if (env.PLUGIN_DATA) return join(env.PLUGIN_DATA, "sessions");
  return join(env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "agent-trace", "codex", "sessions");
}

/**
 * Small file-backed binding store. Each entry lives in its own file so
 * concurrent MCP tool calls cannot overwrite unrelated workspace bindings.
 */
export function createFileSessionStorage(root: string): AgentSessionStorage {
  let temporary = 0;

  async function read(path: string): Promise<StoredEntry | undefined> {
    try {
      const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
      if (typeof parsed !== "object" || parsed === null) return undefined;
      const key = (parsed as { key?: unknown }).key;
      if (typeof key !== "string") return undefined;
      return { key, value: (parsed as { value?: unknown }).value };
    } catch (error) {
      if (isMissing(error) || error instanceof SyntaxError) return undefined;
      throw error;
    }
  }

  return {
    async get(key) {
      const entry = await read(join(root, filename(key)));
      return entry?.key === key ? entry.value : undefined;
    },
    async set(key, value) {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const target = join(root, filename(key));
      const next = `${target}.${process.pid}.${temporary++}.tmp`;
      await writeFile(next, JSON.stringify({ key, value }), { mode: 0o600 });
      await rename(next, target);
    },
    async remove(key) {
      await rm(join(root, filename(key)), { force: true });
    },
    async scan({ prefix, after, limit = 100 }) {
      let names: string[];
      try {
        names = await readdir(root);
      } catch (error) {
        if (isMissing(error)) return { entries: [] };
        throw error;
      }
      const entries: StoredEntry[] = [];
      for (const name of names) {
        if (!name.endsWith(".json")) continue;
        const entry = await read(join(root, name));
        if (entry && entry.key.startsWith(prefix)) entries.push(entry);
      }
      entries.sort((left, right) => left.key.localeCompare(right.key));
      const start = after ? entries.findIndex((entry) => entry.key > after) : 0;
      if (start < 0) return { entries: [] };
      const selected = entries.slice(start, start + limit);
      const next = start + selected.length < entries.length ? selected.at(-1)?.key : undefined;
      return next ? { entries: selected, next } : { entries: selected };
    },
  };
}

export function createSessionStorage(options: CodexOptions, env: NodeJS.ProcessEnv = process.env): AgentSessionStorage {
  return createFileSessionStorage(sessionStoragePath(options, env));
}
