import { randomUUID } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  attachmentUploadSchema,
  cardDetailsSchema,
  cardSchema,
  kanbanItemSchema,
  kanbanSnapshotSchema,
  workspaceSchema,
} from "@agent-trace/contracts";
import type { InjectOptions } from "fastify";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createBackup, restoreBackup, verifyBackup } from "../src/infra/backup.js";
import { readHostToken } from "../src/infra/database.js";

type App = Awaited<ReturnType<typeof createApp>>;

const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

let root: string;
let sourceDir: string;
let sourceApp: App | undefined;
let restoredApp: App | undefined;
let sourceToken: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "agent-trace-backup-"));
  sourceDir = join(root, "source");
  sourceApp = await createApp({ dataDir: sourceDir, port: 4310 });
  sourceToken = readHostToken(sourceDir);
});

afterEach(async () => {
  if (sourceApp) {
    await sourceApp.close();
    sourceApp = undefined;
  }
  if (restoredApp) {
    await restoredApp.close();
    restoredApp = undefined;
  }
  rmSync(root, { recursive: true, force: true });
});

function send(target: App, options: InjectOptions, credential = sourceToken) {
  return target.inject({
    ...options,
    headers: { host: "127.0.0.1:4310", authorization: `Bearer ${credential}`, ...options.headers },
  });
}

async function json(
  target: App,
  method: "GET" | "POST" | "PATCH",
  url: string,
  payload?: object,
  credential = sourceToken,
) {
  const response = await send(target, { method, url, ...(payload ? { payload } : {}) }, credential);
  expect(response.statusCode, response.body).toBeLessThan(300);
  return response.json();
}

async function upload(target: App, cardPath: string, revision: number, bytes: Buffer, credential: string) {
  const boundary = `backup-upload-${randomUUID()}`;
  const response = await send(
    target,
    {
      method: "POST",
      url: `${cardPath}/attachments?revision=${revision}`,
      headers: {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        "idempotency-key": randomUUID(),
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="pixel.gif"\r\nContent-Type: image/gif\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    },
    credential,
  );
  expect(response.statusCode, response.body).toBe(201);
  return attachmentUploadSchema.parse(response.json());
}

async function fixture(target: App, credential: string) {
  const workspace = workspaceSchema.parse(
    await json(target, "POST", "/api/v1/workspaces", { name: "Backup workspace" }, credential),
  );
  const workspaceRoot = `/api/v1/workspaces/${workspace.id}`;
  const board = kanbanItemSchema.parse(
    await json(target, "POST", `${workspaceRoot}/boards`, { title: "Backup board" }, credential),
  );
  const boardRoot = `${workspaceRoot}/boards/${board.id}`;
  const list = kanbanItemSchema.parse(await json(target, "POST", `${boardRoot}/lists`, { title: "Ready" }, credential));
  const sourceCard = cardSchema.parse(
    await json(target, "POST", `${boardRoot}/lists/${list.id}/cards`, { title: "Source card" }, credential),
  );
  const sourcePath = `${boardRoot}/cards/${sourceCard.id}`;
  const described = cardSchema.parse(
    await json(
      target,
      "PATCH",
      `${sourcePath}/details`,
      {
        revision: sourceCard.revision,
        command: {
          type: "description.set",
          value: { format: "markdown", markdown: "# Backup\n\nConteúdo **restaurado** com `código`." },
        },
      },
      credential,
    ),
  );
  const uploaded = await upload(target, sourcePath, described.revision, gif, credential);
  const duplicateResponse = await send(
    target,
    {
      method: "POST",
      url: `${sourcePath}/duplicate`,
      payload: { revision: uploaded.card.revision, title: "Copied card" },
      headers: { "idempotency-key": randomUUID() },
    },
    credential,
  );
  expect(duplicateResponse.statusCode, duplicateResponse.body).toBe(201);
  const copy = cardSchema.parse(duplicateResponse.json());
  const copyDetails = cardDetailsSchema.parse(
    await json(target, "GET", `${boardRoot}/cards/${copy.id}/details`, undefined, credential),
  );
  const copyAttachment = copyDetails.attachments[0];
  expect(copyAttachment).toBeDefined();

  await json(
    target,
    "PATCH",
    `${sourcePath}/details`,
    {
      revision: uploaded.card.revision,
      command: { type: "attachment.archive", archived: true, attachmentId: uploaded.attachment.id },
    },
    credential,
  );

  return {
    workspace,
    workspaceRoot,
    board,
    boardRoot,
    list,
    sourceCard,
    sourcePath,
    copy,
    copyPath: `${boardRoot}/cards/${copy.id}`,
    uploaded,
    copyAttachment: copyAttachment!,
  };
}

it("backs up a running instance and restores the same SQLite state and attachment bytes", async () => {
  const data = await fixture(sourceApp!, sourceToken);
  const orphan = randomUUID();
  mkdirSync(join(sourceDir, "attachments"), { recursive: true });
  cpSync(
    join(sourceDir, "attachments", `${data.uploaded.attachment.id}.blob`),
    join(sourceDir, "attachments", `${orphan}.blob`),
  );

  const snapshotBefore = kanbanSnapshotSchema.parse(
    await json(sourceApp!, "GET", `${data.workspaceRoot}/kanban?boardId=${data.board.id}`, undefined, sourceToken),
  );
  const historyBefore = (await json(
    sourceApp!,
    "GET",
    `${data.workspaceRoot}/history?limit=100`,
    undefined,
    sourceToken,
  )) as { items: Array<{ sequence: number }>; nextCursor: string | null };
  const detailsBefore = cardDetailsSchema.parse(
    await json(sourceApp!, "GET", `${data.sourcePath}/details`, undefined, sourceToken),
  );

  const backupDir = join(root, "backup");
  const created = await createBackup(sourceDir, backupDir);
  expect(created.manifest.counts).toEqual({ attachments: 1, attachmentBytes: gif.length });
  expect(created.manifest.attachments).toEqual([
    expect.objectContaining({ id: data.uploaded.attachment.id, references: 2, size: gif.length }),
  ]);
  expect(readdirSync(join(backupDir, "attachments"))).toEqual([`${data.uploaded.attachment.id}.blob`]);
  expect(existsSync(join(backupDir, "host-token"))).toBe(false);
  expect(created.manifest.source.latestMigration).toBeGreaterThanOrEqual(0);

  await json(
    sourceApp!,
    "POST",
    `${data.boardRoot}/lists/${data.list.id}/cards`,
    { title: "After backup" },
    sourceToken,
  );

  const verified = await verifyBackup(backupDir);
  expect(verified.migrations.applied).toBe(verified.migrations.supported);
  expect(verified.manifest).toEqual(created.manifest);

  await sourceApp!.close();
  sourceApp = undefined;

  mkdirSync(join(root, "occupied"));
  await expect(restoreBackup(backupDir, join(root, "occupied"))).rejects.toThrow(/already exists/);

  const restoredDir = join(root, "restored");
  const restored = await restoreBackup(backupDir, restoredDir);
  expect(restored.manifest).toEqual(created.manifest);
  expect(existsSync(join(restoredDir, "host-token"))).toBe(false);

  restoredApp = await createApp({ dataDir: restoredDir, port: 4310 });
  const restoredToken = readHostToken(restoredDir);
  expect(restoredToken).not.toBe(sourceToken);

  const snapshotAfter = kanbanSnapshotSchema.parse(
    await json(restoredApp, "GET", `${data.workspaceRoot}/kanban?boardId=${data.board.id}`, undefined, restoredToken),
  );
  expect(snapshotAfter.sequence).toBe(snapshotBefore.sequence);
  expect(snapshotAfter.lanes.flatMap((lane) => lane.cards.map((card) => card.id))).toEqual(
    snapshotBefore.lanes.flatMap((lane) => lane.cards.map((card) => card.id)),
  );

  const historyAfter = await json(
    restoredApp,
    "GET",
    `${data.workspaceRoot}/history?limit=100`,
    undefined,
    restoredToken,
  );
  expect(historyAfter).toEqual(historyBefore);

  const detailsAfter = cardDetailsSchema.parse(
    await json(restoredApp, "GET", `${data.sourcePath}/details`, undefined, restoredToken),
  );
  expect(detailsAfter.description).toEqual(detailsBefore.description);
  expect(detailsAfter.card.revision).toBe(detailsBefore.card.revision);

  const bytes = await send(
    restoredApp,
    { url: `${data.copyPath}/attachments/${data.copyAttachment.id}` },
    restoredToken,
  );
  expect(bytes.statusCode, bytes.body).toBe(200);
  expect(bytes.rawPayload).toEqual(gif);
  expect(readdirSync(join(restoredDir, "attachments"))).toEqual([`${data.uploaded.attachment.id}.blob`]);
});

it("rejects tampered, incomplete, or conflicting backups without leaving partial output", async () => {
  const data = await fixture(sourceApp!, sourceToken);
  const backupDir = join(root, "backup");
  await createBackup(sourceDir, backupDir);

  mkdirSync(join(root, "existing-target"));
  await expect(createBackup(sourceDir, join(root, "existing-target"))).rejects.toThrow(/already exists/);
  await expect(restoreBackup(backupDir, join(root, "existing-target"))).rejects.toThrow(/already exists/);

  const tampered = join(root, "tampered");
  cpSync(backupDir, tampered, { recursive: true });
  appendFileSync(join(tampered, "attachments", `${data.uploaded.attachment.id}.blob`), Buffer.from([0]));
  await expect(verifyBackup(tampered)).rejects.toThrow(/unexpected size|checksum/);

  const incomplete = join(root, "incomplete");
  cpSync(backupDir, incomplete, { recursive: true });
  rmSync(join(incomplete, "attachments", `${data.uploaded.attachment.id}.blob`));
  await expect(verifyBackup(incomplete)).rejects.toThrow(/do not match its manifest/);

  rmSync(join(sourceDir, "attachments", `${data.uploaded.attachment.id}.blob`));
  const broken = join(root, "broken");
  await expect(createBackup(sourceDir, broken)).rejects.toThrow(/attachment bytes.*missing/);
  expect(existsSync(broken)).toBe(false);

  const empty = join(root, "empty");
  mkdirSync(empty);
  await expect(createBackup(empty, join(root, "empty-backup"))).rejects.toThrow(/agent-trace\.sqlite/);
  expect(existsSync(join(root, "empty-backup"))).toBe(false);
});
