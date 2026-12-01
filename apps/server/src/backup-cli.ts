import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { backupDirectoryName, BackupError, createBackup, restoreBackup, verifyBackup } from "./infra/backup.js";
import { configuredDataDir } from "./infra/database.js";

const usage = `Usage:
  pnpm backup [--data <data-directory>] [--out <backup-directory>]
  pnpm backup:verify <backup-directory>
  pnpm restore <backup-directory> --to <new-data-directory>

The server may stay running while a backup is created. Restore always targets
a new directory. The host credential is not part of the backup; start the
restored instance once, then run pnpm host:token with AGENT_TRACE_DATA_DIR.
`;

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  let value = bytes;
  let unit = "B";
  for (const candidate of ["KiB", "MiB", "GiB", "TiB"]) {
    value /= 1024;
    unit = candidate;
    if (value < 1024) break;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${unit}`;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      data: { type: "string" },
      out: { type: "string" },
      to: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const command = positionals[0];

  if (values.help || command === undefined) {
    process.stdout.write(usage);
    if (command === undefined) process.exitCode = 1;
    return;
  }

  if (command === "create") {
    if (positionals.length > 1) throw new BackupError("USAGE", "The create command does not accept arguments.");
    const source = values.data ? resolve(values.data) : configuredDataDir();
    const destination = values.out ? resolve(values.out) : resolve("backups", backupDirectoryName());
    const result = await createBackup(source, destination);
    process.stdout.write(
      [
        `Backup created at ${result.directory}`,
        `  database: ${formatBytes(result.manifest.database.size)}`,
        `  attachments: ${result.manifest.counts.attachments} (${formatBytes(result.manifest.counts.attachmentBytes)})`,
        `  latest migration: ${result.manifest.source.latestMigration + 1}`,
        "",
      ].join("\n"),
    );
    return;
  }

  if (command === "verify") {
    const directory = positionals[1];
    if (!directory || positionals.length > 2) {
      throw new BackupError("USAGE", "Provide the backup directory to verify.");
    }
    const result = await verifyBackup(resolve(directory));
    process.stdout.write(
      [
        `Backup is valid: ${result.directory}`,
        `  database: ${formatBytes(result.manifest.database.size)}`,
        `  attachments: ${result.manifest.counts.attachments} (${formatBytes(result.manifest.counts.attachmentBytes)})`,
        `  migrations: ${result.migrations.applied}/${result.migrations.supported}`,
        "",
      ].join("\n"),
    );
    return;
  }

  if (command === "restore") {
    const directory = positionals[1];
    if (!directory || positionals.length > 2 || !values.to) {
      throw new BackupError("USAGE", "Provide the backup directory and a new directory with --to.");
    }
    const result = await restoreBackup(resolve(directory), resolve(values.to));
    process.stdout.write(
      [
        `Restored to ${result.directory}`,
        `  database: ${formatBytes(result.manifest.database.size)}`,
        `  attachments: ${result.manifest.counts.attachments}`,
        "",
        "Start the restored instance with:",
        `  AGENT_TRACE_DATA_DIR=${result.directory} pnpm start`,
        "Then read the new host credential with the same AGENT_TRACE_DATA_DIR:",
        "  pnpm host:token",
        "",
      ].join("\n"),
    );
    return;
  }

  throw new BackupError("USAGE", `Unknown command: ${command}.`);
}

main().catch((error: unknown) => {
  if (error instanceof BackupError) {
    process.stderr.write(`${error.code}: ${error.message}\n`);
  } else {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  }
  process.exitCode = 1;
});
