import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentRegistrationSchema,
  apiErrorSchema,
  attachmentUploadSchema,
  cardDetailsSchema,
  cardActivityPageSchema,
  cardSchema,
  catalogEntrySchema,
  kanbanItemSchema,
  kanbanSnapshotSchema,
  workspaceSchema,
} from "@agent-trace/contracts";
import type { CardCommand, CatalogInput } from "@agent-trace/contracts";
import type { InjectOptions } from "fastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

let app: Awaited<ReturnType<typeof createApp>>;
let dir: string;
let token: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "agent-trace-card-"));
  app = await createApp({ dataDir: dir, port: 4310 });
  token = readHostToken(dir);
});

afterEach(async () => {
  await app.close();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function send(options: InjectOptions, credential = token) {
  return app.inject({
    ...options,
    headers: { host: "127.0.0.1:4310", authorization: `Bearer ${credential}`, ...options.headers },
  });
}

async function json(method: "GET" | "POST" | "PATCH", url: string, payload?: object) {
  const res = await send({ method, url, ...(payload ? { payload } : {}) });
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json();
}

async function boardFixture() {
  const workspace = workspaceSchema.parse(await json("POST", "/api/v1/workspaces", { name: "Card tests" }));
  const root = `/api/v1/workspaces/${workspace.id}`;
  const board = kanbanItemSchema.parse(await json("POST", `${root}/boards`, { title: "Work" }));
  const boardRoot = `${root}/boards/${board.id}`;
  const list = kanbanItemSchema.parse(await json("POST", `${boardRoot}/lists`, { title: "List" }));
  const cards = `${boardRoot}/lists/${list.id}/cards`;
  async function create(title: string) {
    const item = cardSchema.parse(await json("POST", cards, { title }));
    const path = `${boardRoot}/cards/${item.id}`;
    let revision = item.revision;
    async function change(command: CardCommand) {
      const updated = cardSchema.parse(await json("PATCH", `${path}/details`, { revision, command }));
      revision = updated.revision;
      return updated;
    }
    return {
      id: item.id,
      path,
      revision: () => revision,
      change,
      details: async () => cardDetailsSchema.parse(await json("GET", `${path}/details`)),
    };
  }
  const addDefinition = async (definition: CatalogInput) =>
    catalogEntrySchema.parse(await json("POST", `${boardRoot}/catalog`, definition));
  return { root, board, boardRoot, create, addDefinition };
}

it("persists canonical Markdown, typed values, labels, schedules, and checklist order", async () => {
  const board = await boardFixture();
  const card = await board.create("Card");
  const rich = "# Milestone\n\n| Status |\n| --- |\n| **Ready** |";
  await card.change({ type: "description.set", value: { format: "markdown", markdown: rich } });
  expect((await card.details()).description?.markdown).toContain("**Ready**");
  const rejected = await send({
    method: "PATCH",
    url: `${card.path}/details`,
    payload: {
      revision: card.revision(),
      command: { type: "description.set", value: { format: "markdown", markdown: "<!-- ignored -->" } },
    },
  });
  expect(rejected.statusCode).toBe(422);
  expect(apiErrorSchema.parse(rejected.json()).error.code).toBe("DESCRIPTION_UNSUPPORTED");

  const label = await board.addDefinition({ kind: "label", title: "Critical", color: "#8844aa" });
  const field = await board.addDefinition({ kind: "field", title: "Budget", fieldType: "number", options: [] });
  await card.change({ type: "label.set", labelId: label.id, selected: true });
  await card.change({ type: "field.set", fieldId: field.id, value: 25 });
  await card.change({ type: "dates.set", startDate: "2026-12-01", dueDate: "2026-12-03" });
  await card.change({ type: "cover.set", value: { kind: "color", color: "#45aabb" } });

  await card.change({ type: "checklist.create", title: "Steps" });
  const checklistId = (await card.details()).checklists[0]!.id;
  await card.change({ type: "checklistItem.create", checklistId, title: "First" });
  await card.change({ type: "checklistItem.create", checklistId, title: "Second" });
  const [first, second] = (await card.details()).checklists[0]!.items;
  await card.change({ type: "checklistItem.edit", checklistId, itemId: second!.id, title: "Second", completed: true });
  await card.change({ type: "checklistItem.move", checklistId, itemId: second!.id, beforeId: first!.id });
  expect((await card.details()).checklists[0]!.items.map((item) => item.title)).toEqual(["Second", "First"]);

  const snapshot = kanbanSnapshotSchema.parse(await json("GET", `${board.root}/kanban`));
  expect(snapshot.lanes[0]?.cards[0]?.preview).toMatchObject({
    startDate: "2026-12-01",
    dueDate: "2026-12-03",
    cover: { kind: "color", color: "#45aabb" },
    labels: [{ id: label.id, title: "Critical" }],
    progress: { completed: 1, total: 2 },
  });
  expect((await card.details()).fields[field.id]).toBe(25);
  const invalidField = await send({
    method: "PATCH",
    url: `${card.path}/details`,
    payload: {
      revision: card.revision(),
      command: { type: "field.set", fieldId: field.id, value: "25" },
    },
  });
  expect(apiErrorSchema.parse(invalidField.json()).error.code).toBe("INVALID_FIELD_VALUE");
});

it("preserves comment authorship and mentions and rejects dependency cycles", async () => {
  const board = await boardFixture();
  const first = await board.create("First");
  const second = await board.create("Second");
  const agent = agentRegistrationSchema.parse(await json("POST", "/api/v1/actors", { name: "Reviewer" }));

  await first.change({ type: "comment.create", body: "Please review", mentionIds: [agent.actor.id, agent.actor.id] });
  const comment = (await first.details()).comments[0]!;
  expect(comment).toMatchObject({ actorName: "Host", mentionIds: [agent.actor.id] });
  const unauthorized = await send(
    {
      method: "PATCH",
      url: `${first.path}/details`,
      payload: {
        revision: first.revision(),
        command: { type: "comment.edit", commentId: comment.id, body: "Changed", mentionIds: [] },
      },
    },
    agent.token,
  );
  expect(unauthorized.statusCode).toBe(403);

  await first.change({ type: "dependency.create", targetId: second.id, relationship: "blocks" });
  const cycle = await send({
    method: "PATCH",
    url: `${second.path}/details`,
    payload: {
      revision: second.revision(),
      command: { type: "dependency.create", targetId: first.id, relationship: "blocks" },
    },
  });
  expect(apiErrorSchema.parse(cycle.json()).error.code).toBe("DEPENDENCY_CYCLE");
  expect((await first.details()).dependencies).toMatchObject([{ targetId: second.id, targetTitle: "Second" }]);
});

it("streams uploaded bytes safely, serves partial reads, and restores attachments", async () => {
  const board = await boardFixture();
  const card = await board.create("Assets");
  const boundary = "test-upload-boundary";
  const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  const upload = async (filename: string, bytes: Buffer, revision: number, key = randomUUID()) =>
    send({
      method: "POST",
      url: `${card.path}/attachments?revision=${revision}`,
      headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "idempotency-key": key },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/gif\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  const imageKey = randomUUID();
  const createImage = await upload("../sample.gif", gif, card.revision(), imageKey);
  expect(createImage.statusCode, createImage.body).toBe(201);
  const image = attachmentUploadSchema.parse(createImage.json());
  expect(image.attachment).toMatchObject({ name: "sample.gif", preview: "image", mime: "image/gif", size: gif.length });
  expect((await upload("../sample.gif", gif, card.revision(), imageKey)).json()).toEqual(image);
  expect(readdirSync(join(dir, "attachments"))).toEqual([`${image.attachment.id}.blob`]);

  const imageUrl = `${card.path}/attachments/${image.attachment.id}`;
  const range = await send({ url: `${imageUrl}?inline=1`, headers: { range: "bytes=1-6" } });
  expect(range.statusCode).toBe(206);
  expect(range.headers).toMatchObject({ "content-range": `bytes 1-6/${gif.length}`, "content-type": "image/gif" });
  expect(range.rawPayload).toEqual(gif.subarray(1, 7));
  expect((await send({ url: imageUrl, headers: { range: "bytes=999-" } })).statusCode).toBe(416);

  const html = Buffer.from("<html><script>throw new Error('never rendered')</script></html>");
  const raw = attachmentUploadSchema.parse((await upload("sample.html", html, image.card.revision)).json());
  expect(raw.attachment.preview).toBeNull();
  const download = await send({ url: `${card.path}/attachments/${raw.attachment.id}?inline=1` });
  expect(download.headers["content-type"]).toBe("application/octet-stream");
  expect(download.headers["content-disposition"]).toMatch(/^attachment/);
  expect(download.rawPayload).toEqual(html);

  const covered = cardSchema.parse(
    await json("PATCH", `${card.path}/details`, {
      revision: raw.card.revision,
      command: { type: "cover.set", value: { kind: "image", attachmentId: image.attachment.id } },
    }),
  );
  const archived = cardSchema.parse(
    await json("PATCH", `${card.path}/details`, {
      revision: covered.revision,
      command: { type: "attachment.archive", archived: true, attachmentId: image.attachment.id },
    }),
  );
  expect((await card.details()).cover).toBeNull();
  expect((await send({ url: imageUrl })).statusCode).toBe(404);
  await json("PATCH", `${card.path}/details`, {
    revision: archived.revision,
    command: { type: "attachment.archive", archived: false, attachmentId: image.attachment.id },
  });
  expect((await send({ url: imageUrl })).rawPayload).toEqual(gif);
});

it("cleans a rejected upload and preserves the card revision at the configured size limit", async () => {
  await app.close();
  vi.stubEnv("AGENT_TRACE_MAX_UPLOAD_BYTES", "4");
  app = await createApp({ dataDir: dir, port: 4310 });
  const board = await boardFixture();
  const card = await board.create("Limited upload");
  const boundary = "upload-limit-test";
  const payload = Buffer.from(
    [
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="large.txt"',
      "Content-Type: text/plain",
      "",
      "12345",
      `--${boundary}--`,
      "",
    ].join("\r\n"),
  );
  const rejected = await send({
    method: "POST",
    url: `${card.path}/attachments?revision=${card.revision()}`,
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  expect(rejected.statusCode).toBe(413);
  expect(apiErrorSchema.parse(rejected.json()).error.code).toBe("ATTACHMENT_TOO_LARGE");
  expect(readdirSync(join(dir, "attachments"))).toEqual([]);
  expect((await card.details()).card.revision).toBe(card.revision());
});

it("paginates card activity and atomically copies content with an independent attachment identity", async () => {
  const board = await boardFixture();
  const source = await board.create("Source");
  const target = await board.create("Related");
  const body = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  const uploaded = attachmentUploadSchema.parse(
    (
      await send({
        method: "POST",
        url: `${source.path}/attachments?revision=${source.revision()}`,
        headers: { "content-type": "multipart/form-data; boundary=attachment" },
        payload: Buffer.concat([
          Buffer.from('--attachment\r\nContent-Disposition: form-data; name="file"; filename="sample.gif"\r\n\r\n'),
          body,
          Buffer.from("\r\n--attachment--\r\n"),
        ]),
      })
    ).json(),
  );
  let revision = uploaded.card.revision;
  for (const command of [
    { type: "cover.set", value: { kind: "image", attachmentId: uploaded.attachment.id } },
    { type: "description.set", value: { format: "markdown", markdown: "A copied **description**" } },
    { type: "checklist.create", title: "Verify" },
    { type: "dependency.create", targetId: target.id, relationship: "relates" },
    { type: "comment.create", body: "Original comment", mentionIds: [] },
  ] satisfies CardCommand[]) {
    const result = cardSchema.parse(await json("PATCH", `${source.path}/details`, { revision, command }));
    revision = result.revision;
  }

  const history = cardActivityPageSchema.parse(await json("GET", `${source.path}/activity?limit=2`));
  expect(history.items).toMatchObject([
    { actorName: "Host", type: "card.comment.create" },
    { type: "card.dependency.create" },
  ]);
  const next = cardActivityPageSchema.parse(
    await json("GET", `${source.path}/activity?limit=2&before=${history.nextCursor}`),
  );
  expect(next.items.map(({ type }) => type)).toEqual(["card.checklist.create", "card.description.set"]);

  const key = randomUUID();
  const request = {
    method: "POST",
    url: `${source.path}/duplicate`,
    payload: { revision, title: "Copy" },
    headers: { "idempotency-key": key },
  } satisfies InjectOptions;
  const conflict = await send({ ...request, payload: { ...request.payload, revision: revision - 1 } });
  expect(conflict.statusCode).toBe(409);
  const created = await send(request);
  expect(created.statusCode).toBe(201);
  const duplicate = cardSchema.parse(created.json());
  expect((await send(request)).json()).toEqual(duplicate);
  const copyPath = `${board.boardRoot}/cards/${duplicate.id}`;
  const copy = cardDetailsSchema.parse(await json("GET", `${copyPath}/details`));
  expect(copy.description?.markdown).toContain("A copied **description**");
  expect(copy.checklists.map(({ title }) => title)).toEqual(["Verify"]);
  expect(copy.dependencies).toMatchObject([{ targetId: target.id, relationship: "relates" }]);
  expect(copy.comments).toEqual([]);
  const copyFile = copy.attachments[0]!;
  expect(copyFile.id).not.toBe(uploaded.attachment.id);
  expect(copy.cover).toEqual({ kind: "image", attachmentId: copyFile.id });
  expect(readdirSync(join(dir, "attachments"))).toEqual([`${uploaded.attachment.id}.blob`]);
  await json("PATCH", `${source.path}/details`, {
    revision,
    command: { type: "attachment.archive", attachmentId: uploaded.attachment.id, archived: true },
  });
  const copyBytes = await send({ url: `${copyPath}/attachments/${copyFile.id}?inline=1` });
  expect(copyBytes.statusCode).toBe(200);
  expect(copyBytes.rawPayload).toEqual(body);
  const snapshot = kanbanSnapshotSchema.parse(await json("GET", `${board.root}/kanban`));
  expect(snapshot.lanes[0]?.cards.find(({ id }) => id === source.id)?.preview?.counts).toEqual({
    comments: 1,
    attachments: 0,
    dependencies: 1,
  });
  expect(snapshot.lanes[0]?.cards.find(({ id }) => id === duplicate.id)?.preview?.counts).toEqual({
    comments: 0,
    attachments: 1,
    dependencies: 1,
  });
});
