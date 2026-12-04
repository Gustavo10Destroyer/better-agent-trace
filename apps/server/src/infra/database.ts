import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { DescriptionDocument } from "@agent-trace/contracts";
import { descriptionText } from "@agent-trace/editor";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";

export const migrationsFolder = fileURLToPath(new URL("../../drizzle/", import.meta.url));
export const defaultDataDir = fileURLToPath(new URL("../../../../data/", import.meta.url));

/** The preliminary participant migration has the same schema and lacks the Host backfill. */
export function isPreliminaryParticipantMigration(id: number, applied: string, expected: string | undefined) {
  return (
    id === 7 &&
    applied === "c784c04b8902a847940fd377a0423c661a9c9e59568705eb99f1732635423eea" &&
    expected === "3c4cca1819a82792c67b5eb3b62ef159618c32499a6801de0c5ad6886dad2e06"
  );
}

export function configuredDataDir() {
  return process.env.AGENT_TRACE_DATA_DIR ? resolve(process.env.AGENT_TRACE_DATA_DIR) : defaultDataDir;
}

export function readHostToken(dataDir: string) {
  return readFileSync(join(dataDir, "host-token"), "utf8").trim();
}

function initializeHostToken(dataDir: string) {
  try {
    return readHostToken(dataDir);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    const token = `at_host_${randomBytes(32).toString("base64url")}`;
    writeFileSync(join(dataDir, "host-token"), `${token}\n`, { mode: 0o600, flag: "wx" });
    return token;
  }
}

export function openDatabase(dataDir: string) {
  const directory = resolve(dataDir);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const sqlite = new Database(join(directory, "agent-trace.sqlite"), { timeout: 5_000 });

  try {
    sqlite.pragma("foreign_keys = ON");
    sqlite.function("fold_text", { deterministic: true }, (value: string | null) =>
      (value ?? "")
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase(),
    );
    sqlite.function("description_text", { deterministic: true }, (value: string | null) =>
      value === null ? "" : descriptionText(JSON.parse(value) as DescriptionDocument),
    );
    sqlite.pragma("journal_mode = WAL");
    const migrations = readMigrationFiles({ migrationsFolder });
    const hostToken = sqlite
      .transaction(() => {
        sqlite.exec("CREATE TABLE IF NOT EXISTS __agent_trace_migrations (id integer PRIMARY KEY, hash text NOT NULL)");
        const applied = sqlite
          .prepare<[], { id: number; hash: string }>("SELECT id, hash FROM __agent_trace_migrations ORDER BY id")
          .all();
        for (const [index, row] of applied.entries()) {
          const expected = migrations[index]?.hash;
          if (row.id === index && row.hash === expected) continue;
          if (row.id === index && expected && isPreliminaryParticipantMigration(row.id, row.hash, expected)) {
            sqlite.exec(
              "UPDATE actors SET isHost = 1 WHERE type = 'human' AND NOT EXISTS (SELECT 1 FROM actors WHERE isHost = 1)",
            );
            sqlite.prepare("UPDATE __agent_trace_migrations SET hash = ? WHERE id = ?").run(expected, row.id);
            continue;
          }
          throw new Error("The database migrations differ from the checked-in migration history.");
        }
        const insert = sqlite.prepare("INSERT INTO __agent_trace_migrations (id, hash) VALUES (?, ?)");
        for (const [offset, migration] of migrations.slice(applied.length).entries()) {
          for (const statement of migration.sql) sqlite.exec(statement);
          insert.run(applied.length + offset, migration.hash);
        }
        return initializeHostToken(directory);
      })
      .immediate();

    return { db: drizzle(sqlite), hostToken, close: () => sqlite.close() };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

export type AgentTraceDb = ReturnType<typeof openDatabase>["db"];
export type DbTransaction = Parameters<Parameters<AgentTraceDb["transaction"]>[0]>[0];
