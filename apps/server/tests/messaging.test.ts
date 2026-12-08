import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { connectAgent } from "../../../packages/test-support/src/connected-agent.js";
import { AgentTrace } from "../../../packages/sdk/src/sdk.js";
import { createApp } from "../src/app.js";
import { createBackup, restoreBackup } from "../src/infra/backup.js";
import { readHostToken } from "../src/infra/database.js";

let dataDir: string;
let app: Awaited<ReturnType<typeof createApp>>;
let baseUrl: string;
let host: AgentTrace;
const disconnect = new Set<() => void>();
async function connect(sdk: AgentTrace, workspaceId: string) {
  const stop = await connectAgent(sdk.client, workspaceId);
  disconnect.add(stop);
  return stop;
}
const policy = {
  messagesPerMinute: 6,
  collectiveMentionsPerMinute: 1,
  broadcastsPerMinute: 1,
  automatedReplyDepth: 2,
  automatedReplyCooldownMs: 10_000,
};

async function open() {
  app = await createApp({ dataDir, port: 0, messaging: policy });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
  host = new AgentTrace({ baseUrl, token: readHostToken(dataDir) });
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "trace-messages-"));
  await open();
});

afterEach(async () => {
  for (const stop of disconnect) stop();
  disconnect.clear();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function member(workspaceId: string, type: "human" | "agent" = "agent", role: "viewer" | "editor" = "editor") {
  const person = await host.client.createParticipant({
    name: "Same Name",
    type,
    memberships: [{ workspaceId, role }],
  });
  const { token } = await host.client.issueParticipantCredential(person.id, person.revision);
  return { id: person.id, token, sdk: new AgentTrace({ baseUrl, token }) };
}

it("rejects an offline direct message without scheduling it and persists successful sends exactly once", async () => {
  const workspace = await host.workspaces.create({ name: "Shared project" });
  const first = await member(workspace.id);
  const second = await member(workspace.id);
  const outsider = await member(workspace.id);
  const privateRoom = await first.sdk.channels.create(workspace.id, { kind: "direct", participantId: second.id });
  const sameRoom = await second.sdk.channels.create(workspace.id, { kind: "direct", participantId: first.id });
  expect(sameRoom.id).toBe(privateRoom.id);
  expect((await first.sdk.channels.members(workspace.id, privateRoom.id)).items.map(({ id }) => id)).toEqual(
    expect.arrayContaining([first.id, second.id]),
  );

  const key = randomUUID();
  const payload = {
    markdown: "**Handoff**\n\n```ts\nconst ready = true;\n```",
    mentionIds: [second.id],
    priority: "high" as const,
  };
  await expect(first.sdk.messages.send(workspace.id, privateRoom.id, payload, { key })).rejects.toMatchObject({
    status: 409,
    response: { error: { code: "MESSAGE_AGENT_OFFLINE" } },
  });
  expect((await second.sdk.messages.inbox(workspace.id)).items).toEqual([]);
  expect((await first.sdk.messages.history(workspace.id, privateRoom.id)).items).toEqual([]);
  const stop = await connect(second.sdk, workspace.id);
  const sent = await first.sdk.messages.send(workspace.id, privateRoom.id, payload, { key });
  expect(sent).toMatchObject({ sequence: 1, authorId: first.id, mentionIds: [second.id] });
  expect(sent.markdown).toContain("const ready = true;");
  expect(await first.sdk.messages.send(workspace.id, privateRoom.id, payload, { key })).toEqual(sent);
  await expect(
    first.sdk.messages.send(workspace.id, privateRoom.id, { ...payload, markdown: "Different" }, { key }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await outsider.sdk.channels.list(workspace.id)).items).toEqual([]);
  for (const unauthorized of [outsider.sdk, host]) {
    await expect(unauthorized.messages.get(workspace.id, privateRoom.id, sent.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(unauthorized.messages.acknowledge(workspace.id, sent.id)).rejects.toMatchObject({
      status: unauthorized === host ? 403 : 404,
    });
  }

  stop();
  await app.close();
  await open();
  const sender = new AgentTrace({ baseUrl, token: first.token });
  const recipient = new AgentTrace({ baseUrl, token: second.token });
  const snapshot = await recipient.messages.inbox(workspace.id, { includeBody: true, pending: true, mentions: true });
  expect(snapshot.items).toEqual([
    expect.objectContaining({
      id: sent.id,
      message: sent,
      stage: "pending",
      mentioned: true,
      adapterReceivedAt: null,
      contextAvailableAt: null,
      acknowledgedAt: null,
      readAt: null,
    }),
  ]);
  const hint = (await recipient.coordination.sync(workspace.id, { privateAfter: 0 })).private.items;
  expect(hint).toMatchObject([
    {
      type: "inbox.changed",
      entityId: second.id,
      actorId: first.id,
      payload: { mentioned: true, direct: true, priority: "high" },
    },
  ]);
  expect(JSON.stringify(await recipient.coordination.sync(workspace.id, { after: 0 }))).not.toContain(sent.id);

  const received = await recipient.messages.acknowledge(workspace.id, sent.id, { stage: "adapter_received" });
  expect(received).toMatchObject({
    stage: "adapter_received",
    contextAvailableAt: null,
    acknowledgedAt: null,
    readAt: null,
  });
  const contextualized = await recipient.messages.acknowledge(workspace.id, sent.id, { stage: "context_available" });
  expect(contextualized).toMatchObject({ stage: "context_available", acknowledgedAt: null, readAt: null });
  const acknowledged = await recipient.messages.acknowledge(workspace.id, sent.id);
  expect(acknowledged).toMatchObject({ stage: "acknowledged", acknowledgedAt: expect.any(String), readAt: null });
  expect(await recipient.messages.acknowledge(workspace.id, sent.id)).toEqual(acknowledged);
  expect((await recipient.messages.inbox(workspace.id, { pending: true })).items).toEqual([]);

  await connect(sender, workspace.id);
  const response = await recipient.messages.reply(workspace.id, privateRoom.id, sent.id, { markdown: "Received." });
  expect(response).toMatchObject({ threadId: sent.id, sequence: 2, authorId: second.id });
  expect((await sender.messages.inbox(workspace.id, { includeBody: true })).items[0]?.message.id).toBe(response.id);
  const thread = await sender.messages.history(workspace.id, privateRoom.id, { threadId: sent.id });
  expect(thread.items.map(({ id }) => id)).toEqual([response.id, sent.id]);
  expect(thread.items.every(({ markdown }) => markdown === undefined)).toBe(true);
});

it("applies channel membership, identity mentions, priority, search, and per-actor rate limits", async () => {
  const workspace = await host.workspaces.create({ name: "Channels" });
  const author = await member(workspace.id);
  const active = await member(workspace.id);
  const reader = await member(workspace.id, "human", "viewer");
  const otherWorkspace = await host.workspaces.create({ name: "Other workspace" });
  const external = await member(otherWorkspace.id);
  const channel = await author.sdk.channels.create(workspace.id, { kind: "channel", name: "coordenação" });
  await expect(external.sdk.channels.list(workspace.id)).rejects.toMatchObject({ status: 404 });
  expect((await reader.sdk.channels.list(workspace.id)).items).toMatchObject([{ id: channel.id, joined: false }]);
  await expect(reader.sdk.messages.history(workspace.id, channel.id)).rejects.toMatchObject({ status: 404 });
  await reader.sdk.channels.join(workspace.id, channel.id);
  await active.sdk.channels.join(workspace.id, channel.id);
  await connect(active.sdk, workspace.id);
  await expect(
    author.sdk.messages.send(workspace.id, channel.id, { markdown: "Scoped mention", mentionIds: [external.id] }),
  ).rejects.toMatchObject({ status: 404 });

  const first = await author.sdk.messages.send(workspace.id, channel.id, {
    markdown: "Low priority",
    priority: "low",
    mentionIds: [active.id],
  });
  const second = await author.sdk.messages.send(workspace.id, channel.id, {
    markdown: "Urgent checkpoint",
    priority: "urgent",
    mentionAll: true,
  });
  await expect(
    author.sdk.messages.send(workspace.id, channel.id, { markdown: "Again", mentionAll: true }),
  ).rejects.toMatchObject({ response: { error: { code: "COLLECTIVE_MENTION_RATE_LIMIT" } } });
  const page = await active.sdk.messages.inbox(workspace.id, { limit: 1, mentions: true });
  expect(page.items.map(({ id }) => id)).toEqual([second.id]);
  expect(page.nextCursor).toBe(second.id);
  expect(
    (await active.sdk.messages.inbox(workspace.id, { cursor: second.id, mentions: true })).items.map(({ id }) => id),
  ).toEqual([first.id]);
  expect((await reader.sdk.messages.inbox(workspace.id, { mentions: true })).items.map(({ id }) => id)).toEqual([
    second.id,
  ]);
  const search = await reader.sdk.messages.history(workspace.id, channel.id, { q: "checkpoint", includeBody: true });
  expect(search.items.map(({ id }) => id)).toEqual([second.id]);
  await expect(reader.sdk.messages.send(workspace.id, channel.id, { markdown: "Writer only" })).rejects.toMatchObject({
    status: 403,
  });
  expect(await reader.sdk.messages.acknowledge(workspace.id, second.id, { stage: "read" })).toMatchObject({
    readAt: expect.any(String),
    acknowledgedAt: null,
  });

  await active.sdk.channels.leave(workspace.id, channel.id);
  expect((await active.sdk.messages.inbox(workspace.id)).items).toEqual([]);
  await expect(active.sdk.messages.acknowledge(workspace.id, second.id)).rejects.toMatchObject({ status: 404 });
  await expect(active.sdk.messages.history(workspace.id, channel.id)).rejects.toMatchObject({ status: 404 });
  for (let index = 0; index < 4; index++)
    await author.sdk.messages.send(workspace.id, channel.id, { markdown: `Note ${index}` });
  const response = await fetch(`${baseUrl}/api/v1/workspaces/${workspace.id}/conversations/${channel.id}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${author.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ markdown: "Limit" }),
  });
  expect(response.status).toBe(429);
  expect(response.headers.get("retry-after")).toBe("60");
  expect(response.headers.get("cache-control")).toBe("no-store");
});

it("keeps channel history without creating inbox entries for disconnected agents", async () => {
  const workspace = await host.workspaces.create({ name: "Shared channel" });
  const agent = await member(workspace.id);
  const channel = await host.channels.create(workspace.id, { kind: "channel", name: "Discussion" });
  await agent.sdk.channels.join(workspace.id, channel.id);
  const offlineError = { status: 409, response: { error: { code: "MESSAGE_AGENT_OFFLINE" } } };
  await expect(
    host.messages.send(workspace.id, channel.id, { markdown: "Direct mention", mentionIds: [agent.id] }),
  ).rejects.toMatchObject(offlineError);
  await expect(
    host.messages.send(workspace.id, channel.id, { markdown: "Collective mention", mentionAll: true }),
  ).rejects.toMatchObject(offlineError);

  const note = await host.messages.send(workspace.id, channel.id, { markdown: "Public channel note" });
  await connect(agent.sdk, workspace.id);
  expect((await agent.sdk.messages.history(workspace.id, channel.id)).items.map(({ id }) => id)).toEqual([note.id]);
  expect((await agent.sdk.messages.inbox(workspace.id)).items).toEqual([]);
});

it("links a card conversation and scopes private group history and thread references", async () => {
  const workspace = await host.workspaces.create({ name: "Group project" });
  const [first, second, third, outside] = await Promise.all(Array.from({ length: 4 }, () => member(workspace.id)));
  const board = await host.client.createKanbanItem({ workspaceId: workspace.id, kind: "board" }, "Board");
  const list = await host.client.createKanbanItem(
    { workspaceId: workspace.id, boardId: board.id, kind: "list" },
    "List",
  );
  const card = await host.client.createKanbanItem(
    { workspaceId: workspace.id, boardId: board.id, listId: list.id, kind: "card" },
    "Card",
  );
  const linked = await first!.sdk.channels.create(workspace.id, { kind: "card", cardId: card.id });
  expect((await second!.sdk.channels.create(workspace.id, { kind: "card", cardId: card.id })).id).toBe(linked.id);
  const linkedMessage = await first!.sdk.messages.send(workspace.id, linked.id, {
    markdown: "Card discussion",
    references: [{ kind: "card", id: card.id }],
  });
  const group = await first!.sdk.channels.create(workspace.id, {
    kind: "group",
    name: "Small group",
    participantIds: [second!.id, third!.id],
  });
  await expect(
    first!.sdk.messages.reply(workspace.id, group.id, linkedMessage.id, { markdown: "Wrong root" }),
  ).rejects.toMatchObject({ status: 404 });
  await connect(first!.sdk, workspace.id);
  await expect(
    third!.sdk.messages.send(workspace.id, group.id, { markdown: "Reject the whole group send" }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await first!.sdk.messages.inbox(workspace.id)).items).toEqual([]);
  await connect(second!.sdk, workspace.id);
  const groupMessage = await third!.sdk.messages.send(workspace.id, group.id, { markdown: "Group message" });
  expect((await second!.sdk.messages.history(workspace.id, group.id)).items[0]?.id).toBe(groupMessage.id);
  await expect(outside!.sdk.channels.join(workspace.id, group.id)).rejects.toMatchObject({ status: 404 });
  await expect(outside!.sdk.messages.history(workspace.id, group.id)).rejects.toMatchObject({ status: 404 });
});

it("publishes a live private inbox notification after the message can be fetched", async () => {
  const workspace = await host.workspaces.create({ name: "Live handoff" });
  const sender = await member(workspace.id, "human");
  const recipient = await member(workspace.id);
  const channel = await sender.sdk.channels.create(workspace.id, { kind: "direct", participantId: recipient.id });
  const cursor = await recipient.sdk.coordination.sync(workspace.id);
  let inbox: Awaited<ReturnType<typeof recipient.sdk.messages.inbox>> | undefined;
  let ready = false;
  const observed: unknown[] = [];
  const stop = recipient.sdk.client.watchWorkspace(workspace.id, {
    after: cursor.public.sequence,
    onEvents: (events) => observed.push(...events),
    onReset: async () => (await recipient.sdk.coordination.sync(workspace.id)).public.sequence,
    private: {
      after: cursor.private.sequence,
      onEvents: async (events) => {
        observed.push(...events);
        inbox = await recipient.sdk.messages.inbox(workspace.id, { includeBody: true });
      },
      onReset: async () => (await recipient.sdk.coordination.sync(workspace.id)).private.sequence,
    },
    onState(state) {
      ready = state === "live";
    },
  });
  try {
    await expect.poll(() => ready).toBe(true);
    const sent = await sender.sdk.messages.send(workspace.id, channel.id, {
      markdown: "Please review the test output.",
    });
    await expect.poll(() => inbox?.items).toMatchObject([{ message: sent, stage: "pending" }]);
    expect(observed).toMatchObject([
      { type: "inbox.changed", entityId: recipient.id, actorId: sender.id, payload: { priority: "normal" } },
    ]);
    expect(JSON.stringify(observed)).not.toContain(sent.id);
  } finally {
    stop();
  }
});

it("broadcasts only to connected authorized agents", async () => {
  const workspace = await host.workspaces.create({ name: "Broadcast workspace" });
  const separate = await host.workspaces.create({ name: "Other project" });
  const offline = await member(workspace.id, "agent", "viewer");
  const active = await member(workspace.id);
  const human = await member(workspace.id, "human");
  const external = await member(separate.id);
  const broadcast = await host.channels.create(workspace.id, { kind: "broadcast" });
  expect(await active.sdk.channels.create(workspace.id, { kind: "broadcast" })).toMatchObject({ id: broadcast.id });
  expect((await offline.sdk.channels.list(workspace.id, { kind: "broadcast" })).items).toMatchObject([
    { id: broadcast.id, joined: true },
  ]);
  await expect(
    human.sdk.messages.send(workspace.id, broadcast.id, { markdown: "Nobody online" }),
  ).rejects.toMatchObject({ status: 409 });
  await connect(active.sdk, workspace.id);
  const sent = await human.sdk.messages.send(workspace.id, broadcast.id, { markdown: "New workspace priority." });
  expect((await active.sdk.messages.inbox(workspace.id, { mentions: true })).items).toMatchObject([
    { message: { id: sent.id }, stage: "pending", mentioned: true },
  ]);
  await connect(offline.sdk, workspace.id);
  expect((await offline.sdk.messages.inbox(workspace.id)).items).toEqual([]);
  expect((await host.messages.inbox(workspace.id)).items).toEqual([]);
  expect((await human.sdk.messages.inbox(workspace.id)).items).toEqual([]);
  expect((await active.sdk.channels.members(workspace.id, broadcast.id)).items.map(({ id }) => id).sort()).toEqual(
    [offline.id, active.id].sort(),
  );
  await expect(external.sdk.messages.history(workspace.id, broadcast.id)).rejects.toMatchObject({ status: 404 });
  await expect(
    human.sdk.messages.send(workspace.id, broadcast.id, { markdown: "Duplicate announcement." }),
  ).rejects.toMatchObject({ response: { error: { code: "BROADCAST_RATE_LIMIT" } } });
  const channel = await human.sdk.channels.create(workspace.id, { kind: "channel", name: "coordenação" });
  await expect(
    human.sdk.messages.send(workspace.id, channel.id, { markdown: "Channel mention.", mentionAll: true }),
  ).resolves.toMatchObject({ mentionAll: true });
});

it("bounds automated response chains and deduplicates a cause independently of the request key", async () => {
  const workspace = await host.workspaces.create({ name: "Structured handoffs" });
  const first = await member(workspace.id);
  const second = await member(workspace.id);
  const third = await member(workspace.id);
  const group = await host.channels.create(workspace.id, {
    kind: "group",
    name: "Handoff",
    participantIds: [first.id, second.id, third.id],
  });
  const post = (sdk: AgentTrace, body: Parameters<AgentTrace["messages"]["send"]>[2]) =>
    sdk.messages.send(workspace.id, group.id, body);
  await Promise.all([
    connect(first.sdk, workspace.id),
    connect(second.sdk, workspace.id),
    connect(third.sdk, workspace.id),
  ]);
  const start = await post(host, { markdown: "Request a checkpoint." });
  const firstReply = await post(first.sdk, { markdown: "Checkpoint ready.", automatedResponseTo: start.id });
  expect(firstReply).toMatchObject({ threadId: start.id, automatedResponseTo: start.id });
  await expect(post(first.sdk, { markdown: "Duplicate.", automatedResponseTo: start.id })).rejects.toMatchObject({
    response: { error: { code: "AUTOMATED_REPLY_DUPLICATE" } },
  });
  const secondReply = await post(second.sdk, { markdown: "Check passed.", automatedResponseTo: firstReply.id });
  expect(secondReply).toMatchObject({ threadId: start.id, automatedResponseTo: firstReply.id });
  await expect(post(third.sdk, { markdown: "Cycle.", automatedResponseTo: secondReply.id })).rejects.toMatchObject({
    response: { error: { code: "AUTOMATED_REPLY_DEPTH" } },
  });
  const separate = await post(host, { markdown: "Another checkpoint." });
  await expect(post(first.sdk, { markdown: "Too soon.", automatedResponseTo: separate.id })).rejects.toMatchObject({
    status: 429,
    response: { error: { code: "AUTOMATED_REPLY_COOLDOWN" } },
  });
  await expect(post(first.sdk, { markdown: "Manual note." })).resolves.toMatchObject({ automatedResponseTo: null });
});

it("keeps message attachments private across upload, download and backup restore", async () => {
  const workspace = await host.workspaces.create({ name: "Attachment handoff" });
  const sender = await member(workspace.id);
  const recipient = await member(workspace.id);
  const channel = await sender.sdk.channels.create(workspace.id, { kind: "direct", participantId: recipient.id });
  await connect(recipient.sdk, workspace.id);
  const note = await sender.sdk.messages.send(workspace.id, channel.id, { markdown: "See the attached log." });
  const file = new File(["abcdef"], "../../test.txt", { type: "text/html" });
  const address = [workspace.id, channel.id, note.id] as const;
  const key = randomUUID();
  const { attachment } = await sender.sdk.messages.attach(...address, file, { key });
  expect(attachment).toMatchObject({ size: 6, name: "test.txt", mime: "application/octet-stream" });
  expect(await sender.sdk.messages.attach(...address, file, { key })).toEqual({ attachment });
  await expect(recipient.sdk.messages.attach(...address, file)).rejects.toMatchObject({ status: 403 });
  await expect(host.messages.attachments(...address)).rejects.toMatchObject({ status: 404 });
  await expect(host.messages.downloadAttachment(...address, attachment.id)).rejects.toMatchObject({ status: 404 });
  expect((await recipient.sdk.messages.attachments(...address)).items).toEqual([attachment]);
  const part = await recipient.sdk.messages.downloadAttachment(...address, attachment.id, { range: "bytes=1-3" });
  expect(part.status).toBe(206);
  expect(part.headers.get("content-disposition")).toContain("attachment;");
  expect(part.headers.get("cache-control")).toBe("private, no-store");
  expect(await part.text()).toBe("bcd");

  const backupDir = join(dataDir, "backup");
  const restoredDir = join(dataDir, "restored");
  await createBackup(dataDir, backupDir);
  await restoreBackup(backupDir, restoredDir);
  const restored = await createApp({ dataDir: restoredDir, port: 0 });
  try {
    const url = await restored.listen({ host: "127.0.0.1", port: 0 });
    const agent = new AgentTrace({ baseUrl: url, token: recipient.token });
    expect((await agent.messages.attachments(...address)).items).toEqual([attachment]);
    expect(await (await agent.messages.downloadAttachment(...address, attachment.id)).text()).toBe("abcdef");
  } finally {
    restored.server.closeAllConnections();
    await restored.close();
  }
});
