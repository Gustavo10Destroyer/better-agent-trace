import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";
import { createBackup, verifyBackup } from "../src/infra/backup.js";
import { migrationsFolder, openDatabase } from "../src/infra/database.js";
import { Actors } from "../src/modules/actors.js";
import { localExecutionHost } from "../src/modules/execution-hosts.js";
import { Sessions } from "../src/modules/sessions.js";
import { Workspaces } from "../src/modules/workspaces.js";

it("repairs the preliminary participant migration and preserves the original Host and workspace", async () => {
  const root = mkdtempSync(join(tmpdir(), "trace-participant-upgrade-"));
  const dataDir = join(root, "data");
  const filename = join(dataDir, "agent-trace.sqlite");
  const hostId = randomUUID();
  const workspaceId = randomUUID();
  const bindingId = randomUUID();
  const sessionId = randomUUID();
  const credentialId = randomUUID();
  const browserCookie = randomBytes(32).toString("base64url");
  const token = `at_host_${randomBytes(32).toString("base64url")}`;
  const at = new Date().toISOString();
  const migrations = readMigrationFiles({ migrationsFolder });
  mkdirSync(dataDir);
  writeFileSync(join(dataDir, "host-token"), token, { mode: 0o600 });

  function seedDatabase() {
    const db = new Database(filename);
    try {
      db.exec("CREATE TABLE __agent_trace_migrations (id integer PRIMARY KEY, hash text NOT NULL)");
      const record = db.prepare("INSERT INTO __agent_trace_migrations VALUES (?, ?)");
      for (const [id, migration] of migrations.slice(0, 7).entries()) {
        for (const statement of migration.sql) db.exec(statement);
        record.run(id, migration.hash);
      }
      db.prepare(
        "INSERT INTO actors (id, type, name, createdAt, updatedAt) VALUES (?, 'human', 'Existing Host', ?, ?)",
      ).run(hostId, at, at);
      db.prepare("INSERT INTO workspaces (id, name, createdAt, updatedAt) VALUES (?, 'Existing workspace', ?, ?)").run(
        workspaceId,
        at,
        at,
      );
      db.prepare(
        "INSERT INTO directory_bindings (id, workspaceId, path, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)",
      ).run(bindingId, workspaceId, dataDir, at, at);
      db.prepare("INSERT INTO sessions (id, workspaceId, actorId, startedAt) VALUES (?, ?, ?, ?)").run(
        sessionId,
        workspaceId,
        hostId,
        at,
      );
      const pending = readFileSync(join(migrationsFolder, "0007_participants.sql"), "utf8")
        .replace(/^UPDATE .*isHost.*\n/m, "")
        .trimEnd();
      db.exec(pending);
      db.prepare("INSERT INTO agent_credentials (id, actorId, tokenHash, createdAt) VALUES (?, ?, ?, ?)").run(
        credentialId,
        hostId,
        randomBytes(32).toString("hex"),
        at,
      );
      db.prepare("INSERT INTO browser_sessions (tokenHash, credentialId, expiresAt) VALUES (?, ?, ?)").run(
        createHash("sha256").update(browserCookie).digest("hex"),
        credentialId,
        "2099-01-01T00:00:00.000Z",
      );
      record.run(7, createHash("sha256").update(pending).digest("hex"));
    } finally {
      db.close();
    }
  }

  try {
    seedDatabase();
    const backup = join(root, "backup");
    await createBackup(dataDir, backup);
    await expect(verifyBackup(backup)).resolves.toMatchObject({ migrations: { applied: 8 } });

    for (let attempt = 0; attempt < 2; attempt++) {
      const store = openDatabase(dataDir);
      try {
        const actors = new Actors(store.db, store.hostToken);
        const host = actors.authenticate(token);
        expect(actors.authenticateBrowser(browserCookie)).toMatchObject({ id: hostId });
        expect(host).toMatchObject({ id: hostId, isHost: true });
        const workspaces = new Workspaces(store.db);
        expect(workspaces.get(workspaceId).name).toBe("Existing workspace");
        expect(workspaces.resolve(dataDir, host)).toMatchObject({
          binding: { id: bindingId, workspaceId, hostId: localExecutionHost(store.db).id, createdAt: at },
        });
        expect(new Sessions(store.db).get(workspaceId, sessionId)).toMatchObject({ hostId: null, state: "active" });
      } finally {
        store.close();
      }
    }

    const db = new Database(filename);
    try {
      const row = db.prepare<[], { hash: string }>("SELECT hash FROM __agent_trace_migrations WHERE id = 7").get();
      expect(row?.hash).toBe(migrations[7]?.hash);
      db.prepare("UPDATE __agent_trace_migrations SET hash = ? WHERE id = 7").run("0".repeat(64));
    } finally {
      db.close();
    }
    expect(() => openDatabase(dataDir)).toThrow("The database migrations differ");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
