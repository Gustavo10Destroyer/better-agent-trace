import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kanbanSnapshotSchema, workspaceStreamMessageSchema } from "@agent-trace/contracts";
import type { WorkspaceStreamMessage } from "@agent-trace/contracts";
import { WebSocket } from "ws";
import type { RawData } from "ws";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import type { WorkspaceConnection } from "../../../packages/client/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

let host: string;
let app: Awaited<ReturnType<typeof createApp>>;
let dataDir: string;
let token: string;
const sockets = new Set<WebSocket>();

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "agent-trace-stream-"));
  app = await createApp({ dataDir, port: 0 });
  host = new URL(await app.listen({ host: "127.0.0.1", port: 0 })).host;
  token = readHostToken(dataDir);
});

afterEach(async () => {
  for (const socket of sockets) socket.terminate();
  sockets.clear();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function ws(path: string, origin?: string) {
  const socket = new WebSocket(`ws://${host}/api/v1${path}/events`, origin ? { origin } : undefined);
  sockets.add(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return socket;
}

async function post(path: string, payload: object) {
  const response = await app.inject({
    method: "POST",
    url: `/api/v1${path}`,
    headers: { host, authorization: `Bearer ${token}` },
    payload,
  });
  expect(response.statusCode).toBeLessThan(300);
  return response.json();
}

function receive(socket: WebSocket, until: (message: WorkspaceStreamMessage) => boolean) {
  return new Promise<WorkspaceStreamMessage[]>((resolve, reject) => {
    const frames: WorkspaceStreamMessage[] = [];
    function onClose() {
      socket.off("message", onMessage);
      reject(new Error("Stream closed before the expected message."));
    }
    function onMessage(raw: RawData) {
      const frame = workspaceStreamMessageSchema.parse(JSON.parse(raw.toString()));
      frames.push(frame);
      if (!until(frame)) return;
      socket.off("message", onMessage);
      socket.off("close", onClose);
      resolve(frames);
    }
    socket.on("message", onMessage);
    socket.once("close", onClose);
  });
}

function receiveTimed(socket: WebSocket, until: (message: WorkspaceStreamMessage) => boolean) {
  return new Promise<{ at: number; frame: WorkspaceStreamMessage }[]>((resolve, reject) => {
    const frames: { at: number; frame: WorkspaceStreamMessage }[] = [];
    function onClose() {
      socket.off("message", onMessage);
      reject(new Error("Stream closed before the expected message."));
    }
    function onMessage(raw: RawData) {
      const frame = workspaceStreamMessageSchema.parse(JSON.parse(raw.toString()));
      frames.push({ at: performance.now(), frame });
      if (!until(frame)) return;
      socket.off("message", onMessage);
      socket.off("close", onClose);
      resolve(frames);
    }
    socket.on("message", onMessage);
    socket.once("close", onClose);
  });
}

function start(socket: WebSocket, after: number, credential = token) {
  const ready = receive(socket, (frame) => frame.type === "ready");
  socket.send(JSON.stringify({ type: "subscribe", after, token: credential }));
  return ready;
}

function events(frames: WorkspaceStreamMessage[]) {
  return frames.flatMap((frame) => (frame.type === "events" ? frame.events : []));
}

it("sends committed workspace events to two subscribers and replays intervening mutations exactly once", async () => {
  const a = await post("/workspaces", { name: "A" });
  const b = await post("/workspaces", { name: "B" });
  const path = `/workspaces/${a.id}`;
  const snapshotResponse = await app.inject({
    url: `/api/v1${path}/kanban`,
    headers: { host, authorization: `Bearer ${token}` },
  });
  const snapshot = kanbanSnapshotSchema.parse(snapshotResponse.json());
  const agent = await post("/actors", { name: "Peer" });
  const first = await ws(path);
  const second = await ws(path);
  await Promise.all([start(first, snapshot.sequence), start(second, snapshot.sequence, agent.token)]);

  const firstFrames = receive(first, (frame) => frame.type === "events");
  const secondFrames = receive(second, (frame) => frame.type === "events");
  await post(`/workspaces/${b.id}/boards`, { title: "Private to workspace B" });
  const board = await post(`${path}/boards`, { title: "Shared board" });
  const [receivedByFirst, receivedBySecond] = [events(await firstFrames), events(await secondFrames)];
  expect(receivedByFirst).toEqual(receivedBySecond);
  expect(receivedByFirst).toMatchObject([{ workspaceId: a.id, entityId: board.id, type: "board.created" }]);
  first.terminate();

  const lists = `${path}/boards/${board.id}/lists`;
  const todo = await post(lists, { title: "To do" });
  const done = await post(lists, { title: "Done" });
  const card = await post(`${lists}/${todo.id}/cards`, { title: "Task" });
  await post(`${lists}/${todo.id}/cards/${card.id}/move`, {
    revision: card.revision,
    beforeId: null,
    destinationListId: done.id,
  });

  const resumed = await ws(path);
  const replayed = events(await start(resumed, receivedByFirst[0]!.sequence));
  expect(replayed.map((entry) => entry.type)).toEqual(["list.created", "list.created", "card.created", "card.moved"]);
  expect(replayed[3]).toMatchObject({ entityId: card.id, payload: { fromParentId: todo.id, parentId: done.id } });
  expect(new Set(replayed.map((entry) => entry.eventId)).size).toBe(replayed.length);
});

it("drains a replay backlog larger than one batch without waiting for the polling interval", async () => {
  const workspace = await post("/workspaces", { name: "Replay" });
  const path = `/workspaces/${workspace.id}`;
  const board = await post(`${path}/boards`, { title: "Backlog" });
  const list = await post(`${path}/boards/${board.id}/lists`, { title: "Cards" });
  const snapshot = await app.inject({
    url: `/api/v1${path}/kanban`,
    headers: { host, authorization: `Bearer ${token}` },
  });
  const { sequence } = kanbanSnapshotSchema.parse(snapshot.json());
  for (let index = 0; index < 140; index += 1) {
    await post(`${path}/boards/${board.id}/lists/${list.id}/cards`, { title: `Card ${index}` });
  }

  const socket = await ws(path);
  const timed = receiveTimed(socket, (frame) => frame.type === "ready");
  socket.send(JSON.stringify({ type: "subscribe", after: sequence, token }));
  const frames = await timed;
  const replayed = events(frames.map(({ frame }) => frame));
  const firstEvent = frames.find(({ frame }) => frame.type === "events");
  expect(replayed).toHaveLength(140);
  expect(frames.at(-1)!.frame).toEqual({ type: "ready", sequence: sequence + 140 });
  expect(frames.at(-1)!.at - firstEvent!.at).toBeLessThan(100);
});

it("requires a credential and an allowed browser origin and resets a cursor ahead of the snapshot", async () => {
  const workspace = await post("/workspaces", { name: "Stream" });
  const path = `/workspaces/${workspace.id}`;

  await expect(ws(path, "http://localhost:5000")).rejects.toThrow(/403/);
  const unauthenticated = await ws(path);
  const closed = new Promise<number>((resolve) => unauthenticated.once("close", resolve));
  unauthenticated.send(JSON.stringify({ type: "subscribe", after: 0, token: "invalid" }));
  expect(await closed).toBe(4401);

  const socket = await ws(path);
  const reset = receive(socket, (frame) => frame.type === "reset");
  socket.send(JSON.stringify({ type: "subscribe", after: 999, token }));
  expect(await reset).toEqual([{ type: "reset", sequence: 1 }]);
});

it("exposes paginated REST history for the same committed events delivered over the stream", async () => {
  const client = new AgentTraceClient(`http://${host}`, token);
  const a = await client.createWorkspace({ name: "Audit" });
  const b = await client.createWorkspace({ name: "Another workspace" });
  const scope = { workspaceId: a.id, kind: "board" } as const;
  const snapshot = await client.kanbanSnapshot(a.id);
  const first = await client.createKanbanItem(scope, "First");
  const second = await client.createKanbanItem(scope, "Second");
  await client.createKanbanItem({ ...scope, workspaceId: b.id }, "Different scope");
  const socket = await ws(`/workspaces/${a.id}`);
  const replay = events(await start(socket, snapshot.sequence));
  expect(replay.map(({ entityId }) => entityId)).toEqual([first.id, second.id]);

  const query = { type: "board.created", actorId: replay[0]!.actorId, limit: 1 };
  const page = await client.workspaceHistory(a.id, query);
  const next = await client.workspaceHistory(a.id, { ...query, before: page.nextCursor! });
  expect(page.items.map(({ eventId }) => eventId)).toEqual([replay[1]!.eventId]);
  expect(next.items.map(({ eventId }) => eventId)).toEqual([replay[0]!.eventId]);
  expect(page.items[0]).not.toHaveProperty("payload");
  expect(next.nextCursor).toBeNull();
  expect(await client.workspaceEvent(a.id, replay[0]!.eventId)).toEqual(replay[0]);
  await expect(client.workspaceEvent(b.id, replay[0]!.eventId)).rejects.toMatchObject({ status: 404 });
});

it("resynchronizes from REST if the event consumer fails to apply a batch", async () => {
  const client = new AgentTraceClient(`http://${host}`, token);
  const workspace = await client.createWorkspace({ name: "Recover the consumer" });
  const scope = { workspaceId: workspace.id, kind: "board" } as const;
  const { sequence } = await client.kanbanSnapshot(workspace.id);
  const states: WorkspaceConnection[] = [];
  const delivered: string[] = [];
  const recovered: string[] = [];
  let attempts = 0;
  const stop = client.watchWorkspace(workspace.id, {
    after: sequence,
    onEvents: (batch) => {
      if (++attempts === 1) throw new Error("The consumer failed to apply the first batch.");
      delivered.push(...batch.map(({ entityId }) => entityId));
    },
    onReset: async () => {
      const snapshot = await client.kanbanSnapshot(workspace.id);
      recovered.push(...snapshot.boards.map(({ id }) => id));
      return snapshot.sequence;
    },
    onState: (state) => states.push(state),
  });
  try {
    await expect.poll(() => states.at(-1)).toBe("live");
    const first = await client.createKanbanItem(scope, "Requires a reset");
    await expect.poll(() => recovered).toEqual([first.id]);
    await expect.poll(() => states.filter((state) => state === "live")).toHaveLength(2);
    expect(states).toContain("resetting");
    const second = await client.createKanbanItem(scope, "After reset");
    await expect.poll(() => delivered).toEqual([second.id]);
  } finally {
    stop();
  }
});

it("deduplicates human and agent presence and authorizes machine and session metadata", async () => {
  const baseUrl = `http://${host}`;
  const admin = new AgentTraceClient(baseUrl, token);
  const workspace = await admin.createWorkspace({ name: "Presence workspace" });
  const path = `/workspaces/${workspace.id}`;
  const member = await admin.createParticipant({
    type: "human",
    name: "Human viewer",
    memberships: [{ workspaceId: workspace.id, role: "viewer" }],
  });
  const viewerIdentity = await admin.issueParticipantCredential(member.id, member.revision);
  const viewer = new AgentTraceClient(baseUrl, viewerIdentity.token);
  const agent = await admin.registerAgent({ name: "Agent" });
  const machine = await admin.createExecutionHost({ name: "Agent machine", platform: "posix" });
  await admin.setExecutionHostGrant(machine.id, agent.actor.id, true);
  const agentClient = new AgentTraceClient(baseUrl, agent.token);
  const session = await agentClient.startSession(workspace.id, undefined, machine.id);
  const { sequence } = await viewer.workspaceCursor(workspace.id);

  const observing = await ws(path);
  const firstFrame = receive(observing, (frame) => frame.type === "ready");
  observing.send(
    JSON.stringify({ type: "subscribe", after: sequence, token: viewerIdentity.token, presenceVersion: 2 }),
  );
  expect(await firstFrame).toContainEqual({
    type: "participants.presence",
    version: 2,
    participants: [
      expect.objectContaining({ actor: expect.objectContaining({ id: member.id, type: "human" }), connections: [] }),
    ],
  });

  const watchAgent = async () => {
    const socket = await ws(path);
    const ready = receive(socket, (frame) => frame.type === "ready");
    socket.send(JSON.stringify({ type: "subscribe", after: sequence, token: agent.token, sessionId: session.id }));
    await ready;
    return socket;
  };
  const joined = receive(
    observing,
    (frame) =>
      frame.type === "participants.presence" && frame.participants.some(({ actor }) => actor.id === agent.actor.id),
  );
  const [firstAgent, duplicateAgent] = await Promise.all([watchAgent(), watchAgent()]);
  expect((await joined).at(-1)).toMatchObject({
    participants: [
      expect.objectContaining({ actor: expect.objectContaining({ id: member.id }) }),
      expect.objectContaining({
        actor: expect.objectContaining({ id: agent.actor.id }),
        connections: [{ hostId: machine.id, hostName: machine.name, sessionId: session.id }],
      }),
    ],
  });
  expect((await viewer.workspacePresence(workspace.id)).participants).toHaveLength(2);

  const spoof = await ws(path);
  const rejected = new Promise<number>((resolve) => spoof.once("close", resolve));
  spoof.send(
    JSON.stringify({ type: "subscribe", after: sequence, token: viewerIdentity.token, sessionId: session.id }),
  );
  expect(await rejected).toBe(4403);
  const ungranted = await ws(path);
  const denied = new Promise<number>((resolve) => ungranted.once("close", resolve));
  ungranted.send(
    JSON.stringify({ type: "subscribe", after: sequence, token: viewerIdentity.token, hostId: machine.id }),
  );
  expect(await denied).toBe(4404);
  const outsider = await new AgentTraceClient(baseUrl).registerAgent({ name: "Outside" });
  await expect(new AgentTraceClient(baseUrl, outsider.token).workspacePresence(workspace.id)).rejects.toMatchObject({
    status: 404,
  });

  const departed = receive(
    observing,
    (frame) => frame.type === "participants.presence" && frame.participants.length === 1,
  );
  const closed = [firstAgent, duplicateAgent].map(
    (socket) => new Promise<number>((resolve) => socket.once("close", resolve)),
  );
  await admin.setExecutionHostGrant(machine.id, agent.actor.id, false);
  expect(await Promise.all(closed)).toEqual([4403, 4403]);
  expect((await departed).at(-1)).toMatchObject({ participants: [{ actor: { id: member.id } }] });
  expect((await viewer.workspacePresence(workspace.id)).participants).toHaveLength(1);
});

it("records operational status only when an agent reports it for its active session", async () => {
  const admin = new AgentTraceClient(`http://${host}`, token);
  const workspace = await admin.createWorkspace({ name: "Operational status" });
  const owner = await admin.registerAgent({ name: "Agent reporting status" });
  const other = await admin.registerAgent({ name: "Other agent" });
  const agent = new AgentTraceClient(`http://${host}`, owner.token);
  const otherAgent = new AgentTraceClient(`http://${host}`, other.token);
  const session = await agent.startSession(workspace.id);
  const { sequence } = await agent.workspaceCursor(workspace.id);
  const observer = await ws(`/workspaces/${workspace.id}`);
  await start(observer, sequence);
  expect(await admin.sessionOperationalStatus(workspace.id, session.id)).toEqual({ status: null });

  const payload = { state: "working" as const, source: { integration: "SDK test", version: "1" }, revision: 0 };
  await expect(admin.reportSessionStatus(workspace.id, session.id, payload)).rejects.toMatchObject({ status: 403 });
  await expect(otherAgent.reportSessionStatus(workspace.id, session.id, payload)).rejects.toMatchObject({
    status: 403,
  });
  const incoming = receive(observer, (frame) => frame.type === "events");
  const working = await agent.reportSessionStatus(workspace.id, session.id, payload);
  expect(working).toMatchObject({ state: "working", actorId: owner.actor.id, revision: 1 });
  expect(events(await incoming)).toMatchObject([
    {
      type: "session.operational_status",
      actorId: owner.actor.id,
      sessionId: session.id,
      payload: {
        state: "working",
        source: payload.source,
        revision: 1,
      },
    },
  ]);
  expect(await admin.sessionOperationalStatus(workspace.id, session.id)).toEqual({ status: working });
  await expect(agent.reportSessionStatus(workspace.id, session.id, payload)).rejects.toMatchObject({ status: 409 });
  expect(await agent.reportSessionStatus(workspace.id, session.id, { ...payload, revision: 1 })).toEqual(working);
  expect(await agent.workspaceCursor(workspace.id)).toEqual({ sequence: sequence + 1 });

  const waiting = await agent.reportSessionStatus(workspace.id, session.id, {
    ...payload,
    state: "waiting",
    revision: 1,
  });
  expect(waiting).toMatchObject({ state: "waiting", revision: 2 });
  await agent.endSession(workspace.id, session.id, session.revision);
  expect(await admin.sessionOperationalStatus(workspace.id, session.id)).toEqual({ status: null });
  await expect(agent.reportSessionStatus(workspace.id, session.id, { ...payload, revision: 2 })).rejects.toMatchObject({
    status: 409,
  });
});

it("uses separate cursor positions and sends private replay only to the authenticated recipient", async () => {
  const baseUrl = `http://${host}`;
  const admin = new AgentTraceClient(baseUrl, token);
  const workspace = await admin.createWorkspace({ name: "Independent cursors" });
  const another = await admin.createWorkspace({ name: "Separate workspace" });
  const owner = await admin.registerAgent({ name: "Remote participant" });
  const peer = await admin.registerAgent({ name: "Workspace peer" });
  const recipient = new AgentTraceClient(baseUrl, owner.token);
  const other = new AgentTraceClient(baseUrl, peer.token);
  const machine = await admin.createExecutionHost({ name: "Remote host", platform: "posix" });
  await admin.setExecutionHostGrant(machine.id, owner.actor.id, true);
  await recipient.startSession(workspace.id, undefined, machine.id);
  await recipient.startSession(workspace.id, undefined, machine.id);
  const before = await recipient.coordinationSync(workspace.id);
  expect(before.private).toEqual({ sequence: 0, items: [], nextAfter: null });

  const path = `/workspaces/${workspace.id}`;
  const peerSocket = await ws(path);
  const peerFrames = receive(peerSocket, (frame) => frame.type === "ready");
  peerSocket.send(
    JSON.stringify({ type: "subscribe", token: peer.token, after: before.public.sequence, privateAfter: 0 }),
  );
  expect(await peerFrames).toEqual([
    { type: "private.ready", sequence: 0 },
    { type: "ready", sequence: before.public.sequence },
  ]);
  const peerUpdates = receive(peerSocket, (frame) => frame.type === "events");
  await admin.setExecutionHostGrant(machine.id, owner.actor.id, false);
  expect(await peerUpdates).toMatchObject([{ type: "events" }]);

  const scoped = await recipient.coordinationSync(workspace.id, {
    after: before.public.sequence,
    privateAfter: 0,
    limit: 1,
  });
  const first = scoped.private.items[0]!;
  expect(scoped.private).toMatchObject({
    sequence: 2,
    nextAfter: 1,
    items: [{ sequence: 1, type: "execution_host.access_revoked", entityId: machine.id }],
  });
  expect(scoped.public).toMatchObject({
    sequence: before.public.sequence + 2,
    nextAfter: before.public.sequence + 1,
    items: [{ sequence: before.public.sequence + 1, type: "session.ended" }],
  });

  const otherView = await other.coordinationSync(workspace.id, { privateAfter: 0 });
  expect(otherView.private).toEqual({ sequence: 0, items: [], nextAfter: null });
  expect((await recipient.coordinationSync(another.id)).private.sequence).toBe(0);
  await expect(other.coordinationSync(workspace.id, { privateAfter: 1 })).rejects.toMatchObject({ status: 409 });
  await expect(recipient.workspaceEvent(workspace.id, first.eventId)).rejects.toMatchObject({ status: 404 });

  const replayed: string[] = [];
  let stop = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      stop = recipient.watchWorkspace(workspace.id, {
        after: scoped.public.sequence,
        onEvents() {},
        onReset: async () => (await recipient.coordinationSync(workspace.id)).public.sequence,
        private: {
          after: first.sequence,
          onEvents: (events) => replayed.push(...events.map(({ eventId }) => eventId)),
          onReset: async () => (await recipient.coordinationSync(workspace.id)).private.sequence,
        },
        onState(state) {
          if (state === "live") resolve();
          if (state === "unauthorized") reject(new Error("Recipient was denied its own stream."));
        },
      });
    });
  } finally {
    stop();
  }

  const second = await recipient.coordinationSync(workspace.id, { privateAfter: first.sequence });
  expect(second.private).toMatchObject({ sequence: 2, nextAfter: null, items: [{ sequence: 2 }] });
  expect(replayed).toEqual(second.private.items.map(({ eventId }) => eventId));
  await admin.setExecutionHostGrant(machine.id, owner.actor.id, false);
  expect((await recipient.coordinationSync(workspace.id)).private.sequence).toBe(2);
});
