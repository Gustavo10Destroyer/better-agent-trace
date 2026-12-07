import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { z } from "zod";
import { isPreliminaryParticipantMigration, migrationsFolder } from "./database.js";

export const BACKUP_FORMAT = "agent-trace-backup";
export const BACKUP_VERSION = 1;

const databaseFile = "agent-trace.sqlite";
const attachmentsDirectory = "attachments";
const manifestFile = "manifest.json";
const messageAttachmentsMigration = 16;

type SqliteDatabase = InstanceType<typeof Database>;
type MigrationRow = { id: number; hash: string };
type AttachmentRow = { id: string; sourceAttachmentId: string | null; size: number; hash: string };

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

const backupFileSchema = z.strictObject({
  path: z.string().min(1),
  size: z.number().int().nonnegative(),
  sha256: sha256Schema,
});

const backupManifestSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(BACKUP_VERSION),
  createdAt: z.iso.datetime(),
  source: z.strictObject({
    dataDir: z.string().min(1),
    latestMigration: z.number().int().min(-1),
  }),
  database: backupFileSchema,
  attachments: z.array(
    backupFileSchema.extend({
      id: z.uuidv4(),
      references: z.number().int().positive(),
    }),
  ),
  counts: z.strictObject({
    attachments: z.number().int().nonnegative(),
    attachmentBytes: z.number().int().nonnegative(),
  }),
  hostTokenIncluded: z.literal(false),
});

export type BackupManifest = z.infer<typeof backupManifestSchema>;

export class BackupError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "BackupError";
  }
}

export interface BackupResult {
  directory: string;
  manifest: BackupManifest;
}

export interface BackupVerification extends BackupResult {
  migrations: { applied: number; supported: number };
}

function isMissing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function asBackupError(error: unknown, code: string, message: string) {
  if (error instanceof BackupError) return error;
  if (isMissing(error)) return new BackupError(code, message);
  return error;
}

async function pathExists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function fileInfo(path: string, code: string, message: string) {
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new BackupError(code, message);
    return info;
  } catch (error) {
    throw asBackupError(error, code, message);
  }
}

async function hashFile(path: string) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    hash.update(buffer);
  }
  return { size, sha256: hash.digest("hex") };
}

async function copyAndHash(source: string, destination: string) {
  const hash = createHash("sha256");
  let size = 0;
  const meter = new Transform({
    transform: (chunk: Buffer, _encoding, done) => {
      size += chunk.length;
      hash.update(chunk);
      done(null, chunk);
    },
  });
  await pipeline(createReadStream(source), meter, createWriteStream(destination, { flags: "wx", mode: 0o600 }));
  return { size, sha256: hash.digest("hex") };
}

async function syncFile(path: string) {
  const handle = await open(path, "r+");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function removeSidecars(databasePath: string) {
  await Promise.all(["-wal", "-shm"].map((suffix) => rm(`${databasePath}${suffix}`, { force: true })));
}

function inspectSnapshot(databasePath: string) {
  const sqlite = new Database(databasePath, { fileMustExist: true });
  try {
    sqlite.pragma("journal_mode = DELETE");
    checkIntegrity(sqlite);
    const migrations = checkMigrations(sqlite);
    return { migrations, ...readAttachmentReferences(sqlite, migrations.applied) };
  } finally {
    sqlite.close();
  }
}

async function copyFilePrivate(source: string, destination: string) {
  await copyFile(source, destination);
  await chmod(destination, 0o600);
}

function checkIntegrity(sqlite: SqliteDatabase) {
  const integrity = sqlite.pragma("integrity_check", { simple: true });
  if (integrity !== "ok") {
    throw new BackupError("BACKUP_DATABASE_INVALID", `SQLite integrity check failed: ${String(integrity)}`);
  }
  const foreignKeys = sqlite.pragma("foreign_key_check") as unknown[];
  if (!Array.isArray(foreignKeys) || foreignKeys.length > 0) {
    throw new BackupError("BACKUP_DATABASE_INVALID", "SQLite foreign key check found inconsistent rows.");
  }
}

function checkMigrations(sqlite: SqliteDatabase) {
  const migrations = readMigrationFiles({ migrationsFolder });
  let rows: MigrationRow[];
  try {
    rows = sqlite.prepare<[], MigrationRow>("SELECT id, hash FROM __agent_trace_migrations ORDER BY id").all();
  } catch {
    throw new BackupError("BACKUP_DATABASE_INVALID", "The database does not contain Agent Trace migration history.");
  }
  if (rows.length > migrations.length) {
    throw new BackupError(
      "BACKUP_VERSION_UNSUPPORTED",
      `The backup uses ${rows.length} migrations, but this build supports ${migrations.length}.`,
    );
  }
  for (const [index, row] of rows.entries()) {
    const expected = migrations[index]?.hash;
    if (row.id !== index || (row.hash !== expected && !isPreliminaryParticipantMigration(row.id, row.hash, expected))) {
      throw new BackupError("BACKUP_DATABASE_INVALID", "The database migration history differs from this build.");
    }
  }
  return { applied: rows.length, supported: migrations.length };
}

function readAttachmentReferences(sqlite: SqliteDatabase, appliedMigrations: number) {
  let rows: AttachmentRow[];
  try {
    rows = sqlite
      .prepare<[], AttachmentRow>("SELECT id, sourceAttachmentId, size, hash FROM card_attachments ORDER BY id")
      .all();
    if (appliedMigrations > messageAttachmentsMigration) {
      rows = rows.concat(
        sqlite
          .prepare<[], AttachmentRow>("SELECT id, NULL AS sourceAttachmentId, size, hash FROM message_attachments")
          .all(),
      );
    }
  } catch {
    throw new BackupError("BACKUP_DATABASE_INVALID", "The backup does not contain the required attachment metadata.");
  }

  const byId = new Map(rows.map((row) => [row.id, row]));
  const references = new Map<string, number>();
  for (const row of rows) {
    let owner = row;
    const seen = new Set<string>();
    while (owner.sourceAttachmentId !== null) {
      if (seen.has(owner.id)) {
        throw new BackupError("BACKUP_ATTACHMENT_INVALID", `Attachment ${row.id} has a cyclic source reference.`);
      }
      seen.add(owner.id);
      const parent = byId.get(owner.sourceAttachmentId);
      if (!parent) {
        throw new BackupError(
          "BACKUP_ATTACHMENT_INVALID",
          `Attachment ${row.id} references missing attachment ${owner.sourceAttachmentId}.`,
        );
      }
      owner = parent;
    }
    if (row.size !== owner.size || row.hash !== owner.hash) {
      throw new BackupError("BACKUP_ATTACHMENT_INVALID", `Attachment ${row.id} differs from its stored bytes.`);
    }
    references.set(owner.id, (references.get(owner.id) ?? 0) + 1);
  }
  return { byId, references };
}

async function readManifest(directory: string) {
  let contents: string;
  try {
    contents = await readFile(join(directory, manifestFile), "utf8");
  } catch (error) {
    throw asBackupError(error, "BACKUP_MANIFEST_MISSING", "The backup manifest is missing.");
  }
  try {
    return backupManifestSchema.parse(JSON.parse(contents));
  } catch {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "The backup manifest is invalid.");
  }
}

async function verifyFile(path: string, expected: { size: number; sha256: string }) {
  const info = await fileInfo(path, "BACKUP_FILE_MISSING", `The backup file ${basename(path)} is missing.`);
  if (info.size !== expected.size) {
    throw new BackupError("BACKUP_CHECKSUM_MISMATCH", `The backup file ${basename(path)} has an unexpected size.`);
  }
  const actual = await hashFile(path);
  if (actual.sha256 !== expected.sha256) {
    throw new BackupError("BACKUP_CHECKSUM_MISMATCH", `The backup file ${basename(path)} failed its checksum.`);
  }
}

export function backupDirectoryName(now = new Date()) {
  return `agent-trace-${now.toISOString().replaceAll(":", "-").replace(".", "-")}`;
}

export async function createBackup(dataDir: string, destination: string): Promise<BackupResult> {
  const sourceDir = resolve(dataDir);
  const target = resolve(destination);
  if (!basename(target)) throw new BackupError("BACKUP_DESTINATION_INVALID", "Choose a directory name for the backup.");
  if (target === sourceDir) {
    throw new BackupError("BACKUP_DESTINATION_INVALID", "The backup destination must differ from the data directory.");
  }

  const sourceDatabase = join(sourceDir, databaseFile);
  await fileInfo(sourceDatabase, "BACKUP_DATABASE_MISSING", "The data directory does not contain agent-trace.sqlite.");
  if (await pathExists(target)) {
    throw new BackupError("BACKUP_DESTINATION_EXISTS", "The backup destination already exists.");
  }

  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(target), `${basename(target)}.partial-${randomBytes(4).toString("hex")}`);
  await mkdir(temporary, { mode: 0o700 });

  try {
    const snapshot = join(temporary, databaseFile);
    const source = new Database(sourceDatabase, { fileMustExist: true, timeout: 5_000 });
    try {
      source.pragma("busy_timeout = 5000");
      await source.backup(snapshot);
    } finally {
      source.close();
    }
    await chmod(snapshot, 0o600);
    const snapshotState = inspectSnapshot(snapshot);
    await removeSidecars(snapshot);
    await syncFile(snapshot);
    const database = await hashFile(snapshot);
    await mkdir(join(temporary, attachmentsDirectory), { recursive: true, mode: 0o700 });

    const attachments: BackupManifest["attachments"] = [];
    let attachmentBytes = 0;
    for (const [id, referenceCount] of [...snapshotState.references.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const owner = snapshotState.byId.get(id);
      if (!owner) throw new BackupError("BACKUP_ATTACHMENT_INVALID", `Attachment ${id} is unavailable.`);
      const sourceFile = join(sourceDir, attachmentsDirectory, `${id}.blob`);
      const info = await fileInfo(
        sourceFile,
        "BACKUP_ATTACHMENT_MISSING",
        `The attachment bytes for ${id} are missing.`,
      );
      if (info.size !== owner.size) {
        throw new BackupError("BACKUP_ATTACHMENT_INVALID", `Attachment ${id} differs from its stored metadata.`);
      }
      const copied = await copyAndHash(sourceFile, join(temporary, attachmentsDirectory, `${id}.blob`));
      if (copied.size !== owner.size || copied.sha256 !== owner.hash) {
        throw new BackupError("BACKUP_ATTACHMENT_INVALID", `Attachment ${id} failed its checksum.`);
      }
      attachmentBytes += copied.size;
      attachments.push({
        id,
        path: `${attachmentsDirectory}/${id}.blob`,
        size: copied.size,
        sha256: copied.sha256,
        references: referenceCount,
      });
    }

    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: new Date().toISOString(),
      source: { dataDir: sourceDir, latestMigration: snapshotState.migrations.applied - 1 },
      database: { path: databaseFile, size: database.size, sha256: database.sha256 },
      attachments,
      counts: { attachments: attachments.length, attachmentBytes },
      hostTokenIncluded: false,
    };
    await writeFile(join(temporary, manifestFile), `${JSON.stringify(manifest, null, 2)}\n`, {
      mode: 0o600,
      flag: "wx",
    });
    await syncFile(join(temporary, manifestFile));
    await rename(temporary, target);
    return { directory: target, manifest };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

export async function verifyBackup(directory: string): Promise<BackupVerification> {
  const root = resolve(directory);
  const manifest = await readManifest(root);

  if (manifest.database.path !== databaseFile) {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "The backup database path is invalid.");
  }
  if (manifest.counts.attachments !== manifest.attachments.length) {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "The backup attachment count is invalid.");
  }
  const attachmentBytes = manifest.attachments.reduce((total, attachment) => total + attachment.size, 0);
  if (manifest.counts.attachmentBytes !== attachmentBytes) {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "The backup attachment byte count is invalid.");
  }
  const ids = new Set<string>();
  for (const attachment of manifest.attachments) {
    if (ids.has(attachment.id)) {
      throw new BackupError("BACKUP_MANIFEST_INVALID", `The backup lists attachment ${attachment.id} more than once.`);
    }
    if (attachment.path !== `${attachmentsDirectory}/${attachment.id}.blob`) {
      throw new BackupError("BACKUP_MANIFEST_INVALID", `The backup path for attachment ${attachment.id} is invalid.`);
    }
    ids.add(attachment.id);
  }

  const expectedRootEntries = new Set([manifestFile, databaseFile, attachmentsDirectory]);
  const rootEntries = await readdir(root).catch((error: unknown) => {
    throw asBackupError(error, "BACKUP_DIRECTORY_MISSING", "The backup directory is unavailable.");
  });
  for (const entry of rootEntries) {
    if (!expectedRootEntries.has(entry)) {
      throw new BackupError("BACKUP_MANIFEST_INVALID", `The backup contains an unexpected entry: ${entry}.`);
    }
  }
  for (const entry of expectedRootEntries) {
    if (!rootEntries.includes(entry)) {
      throw new BackupError("BACKUP_FILE_MISSING", `The backup is missing ${entry}.`);
    }
  }

  const expectedBlobs = new Set([...ids].map((id) => `${id}.blob`));
  const actualBlobs = await readdir(join(root, attachmentsDirectory)).catch((error: unknown) => {
    throw asBackupError(error, "BACKUP_FILE_MISSING", "The backup attachment directory is missing.");
  });
  if (actualBlobs.length !== expectedBlobs.size || actualBlobs.some((entry) => !expectedBlobs.has(entry))) {
    throw new BackupError("BACKUP_MANIFEST_INVALID", "The backup attachment files do not match its manifest.");
  }

  await verifyFile(join(root, databaseFile), manifest.database);
  for (const attachment of manifest.attachments) {
    await verifyFile(join(root, `${attachmentsDirectory}/${attachment.id}.blob`), attachment);
  }

  const databasePath = join(root, databaseFile);
  const sqlite = new Database(databasePath, { readonly: true, fileMustExist: true });
  let migrations: { applied: number; supported: number };
  try {
    if (sqlite.pragma("journal_mode", { simple: true }) !== "delete") {
      throw new BackupError("BACKUP_DATABASE_INVALID", "The backup database is not a standalone SQLite snapshot.");
    }
    checkIntegrity(sqlite);
    migrations = checkMigrations(sqlite);
    if (manifest.source.latestMigration !== migrations.applied - 1) {
      throw new BackupError("BACKUP_MANIFEST_INVALID", "The backup migration metadata does not match its database.");
    }
    const { byId, references } = readAttachmentReferences(sqlite, migrations.applied);
    if (references.size !== manifest.attachments.length) {
      throw new BackupError("BACKUP_MANIFEST_INVALID", "The backup attachment metadata does not match its manifest.");
    }
    for (const attachment of manifest.attachments) {
      const owner = byId.get(attachment.id);
      const storedReferences = references.get(attachment.id);
      if (
        !owner ||
        owner.sourceAttachmentId !== null ||
        storedReferences !== attachment.references ||
        owner.size !== attachment.size ||
        owner.hash !== attachment.sha256
      ) {
        throw new BackupError(
          "BACKUP_MANIFEST_INVALID",
          `Attachment ${attachment.id} does not match the backup manifest.`,
        );
      }
    }
    for (const id of references.keys()) {
      if (!ids.has(id)) {
        throw new BackupError("BACKUP_MANIFEST_INVALID", `Attachment ${id} is missing from the backup manifest.`);
      }
    }
  } finally {
    sqlite.close();
    await removeSidecars(databasePath);
  }

  return { directory: root, manifest, migrations };
}

export async function restoreBackup(directory: string, targetDirectory: string): Promise<BackupVerification> {
  const verification = await verifyBackup(directory);
  const target = resolve(targetDirectory);
  if (!basename(target)) throw new BackupError("RESTORE_TARGET_INVALID", "Choose a directory name for the restore.");
  if (await pathExists(target)) {
    throw new BackupError("RESTORE_TARGET_EXISTS", "The restore target already exists. Choose a new directory.");
  }

  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(target), `${basename(target)}.partial-${randomBytes(4).toString("hex")}`);
  await mkdir(temporary, { mode: 0o700 });

  try {
    await copyFilePrivate(join(verification.directory, databaseFile), join(temporary, databaseFile));
    await mkdir(join(temporary, attachmentsDirectory), { recursive: true, mode: 0o700 });
    for (const attachment of verification.manifest.attachments) {
      await copyFilePrivate(
        join(verification.directory, attachmentsDirectory, `${attachment.id}.blob`),
        join(temporary, attachmentsDirectory, `${attachment.id}.blob`),
      );
    }
    await verifyFile(join(temporary, databaseFile), verification.manifest.database);
    for (const attachment of verification.manifest.attachments) {
      await verifyFile(join(temporary, attachmentsDirectory, `${attachment.id}.blob`), attachment);
    }
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }

  return { ...verification, directory: target };
}
