import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskLease } from "@agent-trace/contracts";
import { connectAgent } from "../../../packages/test-support/src/connected-agent.js";
import { AgentTrace } from "../../../packages/sdk/src/sdk.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

let app: Awaited<ReturnType<typeof createApp>>;
let baseUrl: string;
let dataDir: string;
let host: AgentTrace;
const policy = { leaseMs: 5_000, concurrency: 2 };

async function open() {
  app = await createApp({ dataDir, port: 0, taskExecution: policy });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
  host = new AgentTrace({ baseUrl, token: readHostToken(dataDir) });
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "trace-task-pool-"));
  await open();
});

afterEach(async () => {
  await app.close();
  vi.useRealTimers();
  rmSync(dataDir, { recursive: true, force: true });
});

async function board(name = "Shared workspace") {
  const workspace = await host.workspaces.create({ name });
  const board = await host.client.createKanbanItem({ workspaceId: workspace.id, kind: "board" }, "Board");
  const list = await host.client.createKanbanItem(
    { workspaceId: workspace.id, boardId: board.id, kind: "list" },
    "List",
  );
  const input = { workspaceId: workspace.id, boardId: board.id, listId: list.id };
  return { workspace, board, list, input };
}

async function agent(name: string, workspaceId: string, role: "editor" | "viewer" = "editor") {
  const actor = await host.client.createParticipant({ type: "agent", name, memberships: [{ workspaceId, role }] });
  const { token } = await host.client.issueParticipantCredential(actor.id, actor.revision);
  return { actor, token, sdk: new AgentTrace({ baseUrl, token }) };
}

function authority(lease: TaskLease | null) {
  if (!lease) throw new Error("Task has no lease");
  return { leaseId: lease.id, sessionId: lease.sessionId };
}

it("serializes claims, validates sessions, and keeps operational state outside the Kanban card", async () => {
  const { workspace, input } = await board();
  const { workspaceId } = input;
  const alpha = await agent("Alpha", workspaceId);
  const beta = await agent("Beta", workspaceId);
  const [alphaSession, betaSession] = await Promise.all([
    alpha.sdk.sessions.start(workspaceId),
    beta.sdk.sessions.start(workspaceId),
  ]);
  const card = await host.client.createKanbanItem({ ...input, kind: "card" }, "Existing card");
  const task = await host.tasks.publish(workspaceId, card.id, { revision: 0, published: true, priority: "high" });
  expect(task).toMatchObject({ cardId: card.id, state: "available", revision: 1 });
  await expect(
    alpha.sdk.tasks.claim(workspaceId, card.id, { sessionId: betaSession.id, revision: task.revision }),
  ).rejects.toMatchObject({ status: 403 });

  const key = randomUUID();
  const competitors = [
    { ...alpha, session: alphaSession },
    { ...beta, session: betaSession },
  ];
  const results = await Promise.allSettled(
    competitors.map(({ sdk, session }) =>
      sdk.tasks.claim(workspaceId, card.id, { sessionId: session.id, revision: task.revision }, { key }),
    ),
  );
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { status: 409 } });
  const winner = competitors[results.findIndex(({ status }) => status === "fulfilled")]!;
  const loser = competitors.find(({ actor }) => actor.id !== winner.actor.id)!;
  const claimed = await winner.sdk.tasks.claim(
    workspaceId,
    card.id,
    { sessionId: winner.session.id, revision: task.revision },
    { key },
  );
  expect(claimed.lease?.actorId).toBe(winner.actor.id);
  expect((await host.tasks.leases(workspaceId, card.id)).items).toHaveLength(1);
  await expect(
    loser.sdk.tasks.command(workspaceId, card.id, {
      action: "release",
      revision: claimed.revision,
      ...authority(claimed.lease),
    }),
  ).rejects.toMatchObject({ status: 409 });
  const started = await winner.sdk.tasks.command(workspaceId, card.id, {
    action: "start",
    revision: claimed.revision,
    ...authority(claimed.lease),
  });
  const completed = await winner.sdk.tasks.command(workspaceId, card.id, {
    action: "complete",
    revision: started.revision,
    result: "Work delivered",
    ...authority(started.lease),
  });
  expect(completed).toMatchObject({ state: "completed", progress: 100, result: "Work delivered", lease: null });
  expect(await host.client.kanbanItem({ ...input, kind: "card" }, card.id)).toMatchObject({
    parentId: input.listId,
    revision: card.revision,
    completed: false,
  });
  expect((await host.coordination.sync(workspaceId, { after: 0 })).public.items).toContainEqual(
    expect.objectContaining({ type: "task.claimed", entityId: card.id, actorId: winner.actor.id }),
  );
  expect(workspace.id).toBe(completed.workspaceId);
});

it("recovers expired work after restart with the checkpoint, progress, and previous lease intact", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
  const { input } = await board();
  const { workspaceId, boardId, listId } = input;
  const alpha = await agent("Offline", workspaceId);
  const beta = await agent("Available", workspaceId);
  const sessions = await Promise.all([alpha.sdk.sessions.start(workspaceId), beta.sdk.sessions.start(workspaceId)]);
  const task = await alpha.sdk.tasks.create(workspaceId, { boardId, listId, title: "Recover this task" });
  const claimed = await alpha.sdk.tasks.claim(workspaceId, task.cardId, {
    revision: task.revision,
    sessionId: sessions[0].id,
  });
  const checkpoint = await alpha.sdk.checkpoints.create(workspaceId, {
    objective: "Preserve work",
    currentStatus: "Half complete",
    references: [{ kind: "card", id: task.cardId }],
  });
  const progress = await alpha.sdk.tasks.command(workspaceId, task.cardId, {
    action: "progress",
    revision: claimed.revision,
    progress: 53,
    checkpointId: checkpoint.id,
    ...authority(claimed.lease),
  });
  const channel = await beta.sdk.channels.create(workspaceId, { kind: "direct", participantId: alpha.actor.id });
  const disconnect = await connectAgent(alpha.sdk.client, workspaceId);
  try {
    await beta.sdk.messages.send(workspaceId, channel.id, {
      markdown: "Private handoff",
      mentionIds: [alpha.actor.id],
    });
  } finally {
    disconnect();
  }
  const context = await alpha.sdk.coordination.getContext(workspaceId, { sessionId: sessions[0].id });
  expect(context).toMatchObject({
    actor: { id: alpha.actor.id },
    task: { cardId: task.cardId, progress: 53, lease: { id: progress.lease!.id } },
    checkpoint: { id: checkpoint.id, objective: "Preserve work" },
    unreadMentions: 1,
    pendingMessages: 1,
  });
  expect(JSON.stringify(context)).not.toContain("Private handoff");
  await expect(alpha.sdk.coordination.getContext(workspaceId, { sessionId: sessions[1].id })).rejects.toMatchObject({
    status: 403,
  });

  vi.setSystemTime(new Date("2026-12-08T12:00:02Z"));
  const renewal = await alpha.sdk.tasks.renew(workspaceId, {
    items: [{ cardId: task.cardId, ...authority(progress.lease) }],
  });
  expect(renewal.items[0]).toMatchObject({ expiresAt: "2026-12-08T12:00:07.000Z" });
  vi.setSystemTime(new Date("2026-12-08T12:00:08Z"));
  expect((await alpha.sdk.coordination.getContext(workspaceId, { sessionId: sessions[0].id })).task).toBeNull();
  expect((await beta.sdk.tasks.available(workspaceId)).items).toContainEqual(
    expect.objectContaining({
      cardId: task.cardId,
      progress: 53,
      checkpointId: checkpoint.id,
      lease: null,
    }),
  );
  await expect(
    alpha.sdk.tasks.renew(workspaceId, { items: [{ cardId: task.cardId, ...authority(progress.lease) }] }),
  ).rejects.toMatchObject({ response: { error: { code: "LEASE_UNAVAILABLE" } } });
  await app.close();
  await open();

  const resumed = new AgentTrace({ baseUrl, token: beta.token });
  const pickedUp = await resumed.tasks.claim(workspaceId, task.cardId, {
    revision: progress.revision,
    sessionId: sessions[1].id,
  });
  const recovered = await resumed.coordination.getContext(workspaceId, { sessionId: sessions[1].id });
  expect(recovered).toMatchObject({ checkpoint: { id: checkpoint.id }, task: { lease: { id: pickedUp.lease!.id } } });
  expect(pickedUp).toMatchObject({ progress: 53, checkpointId: checkpoint.id, lease: { actorId: beta.actor.id } });
  expect(pickedUp.lease!.id).not.toBe(progress.lease!.id);
  expect((await resumed.tasks.leases(workspaceId, task.cardId)).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: progress.lease!.id, endReason: "expired", actorId: alpha.actor.id }),
      expect.objectContaining({ id: pickedUp.lease!.id, endReason: null, actorId: beta.actor.id }),
    ]),
  );
  const history = await resumed.coordination.sync(workspaceId, { after: 0 });
  expect(history.public.items.filter(({ type }) => type === "task.lease_ended")).toHaveLength(1);
});

it("scopes global availability, checks dependencies and limits, and closes leases on parent archive", async () => {
  const shared = await board();
  const hidden = await board("Hidden workspace");
  const { workspaceId } = shared.input;
  const worker = await agent("Worker", workspaceId);
  const reader = await agent("Viewer", workspaceId, "viewer");
  const session = await worker.sdk.sessions.start(workspaceId);
  const input = { boardId: shared.board.id, listId: shared.list.id };
  const first = await host.tasks.create(workspaceId, { ...input, title: "First", priority: "urgent" });
  const second = await host.tasks.create(workspaceId, { ...input, title: "Second", parentCardId: first.cardId });
  const third = await host.tasks.create(workspaceId, { ...input, title: "Third" });
  const privateTask = await host.tasks.create(hidden.workspace.id, {
    boardId: hidden.board.id,
    listId: hidden.list.id,
    title: "Private",
  });
  await expect(worker.sdk.tasks.get(hidden.workspace.id, privateTask.cardId)).rejects.toMatchObject({ status: 404 });
  await expect(
    reader.sdk.tasks.publish(workspaceId, second.cardId, { published: false, revision: 1 }),
  ).rejects.toMatchObject({ status: 403 });

  await host.client.changeCard({ ...shared.input, cardId: first.cardId }, 1, {
    type: "dependency.create",
    relationship: "blocks",
    targetId: second.cardId,
  });
  expect((await worker.sdk.tasks.available()).items.map(({ cardId }) => cardId)).toEqual([first.cardId, third.cardId]);
  const page = await worker.sdk.tasks.list(undefined, { limit: 1 });
  expect(page.items.map(({ cardId }) => cardId)).toEqual([first.cardId]);
  const nextPage = await worker.sdk.tasks.list(undefined, { cursor: page.nextCursor!, limit: 3 });
  expect(nextPage.items.map(({ cardId }) => cardId)).toEqual(expect.arrayContaining([second.cardId, third.cardId]));
  expect(nextPage.items.map(({ cardId }) => cardId)).not.toContain(privateTask.cardId);
  await expect(
    worker.sdk.tasks.claim(workspaceId, second.cardId, { revision: 1, sessionId: session.id }),
  ).rejects.toMatchObject({ response: { error: { code: "TASK_DEPENDENCIES_BLOCKED" } } });
  const activeFirst = await worker.sdk.tasks.claim(workspaceId, first.cardId, { revision: 1, sessionId: session.id });
  const activeThird = await worker.sdk.tasks.claim(workspaceId, third.cardId, { revision: 1, sessionId: session.id });
  const key = randomUUID();
  const fourth = await host.tasks.create(workspaceId, { ...input, title: "Fourth" }, { key });
  expect(await host.tasks.create(workspaceId, { ...input, title: "Fourth" }, { key })).toEqual(fourth);
  await expect(
    worker.sdk.tasks.claim(workspaceId, fourth.cardId, { revision: 1, sessionId: session.id }),
  ).rejects.toMatchObject({ response: { error: { code: "TASK_CONCURRENCY_LIMIT" } } });
  await worker.sdk.tasks.command(workspaceId, first.cardId, {
    action: "complete",
    result: "Done",
    revision: activeFirst.revision,
    ...authority(activeFirst.lease),
  });
  expect((await worker.sdk.tasks.available()).items.map(({ cardId }) => cardId)).toContain(second.cardId);

  const archived = await host.client.archiveKanbanItem(
    { workspaceId, boardId: shared.board.id, kind: "list" },
    shared.list.id,
    shared.list.revision,
    true,
  );
  expect((await worker.sdk.tasks.list(workspaceId)).items).toEqual([]);
  await host.client.archiveKanbanItem(
    { workspaceId, boardId: shared.board.id, kind: "list" },
    shared.list.id,
    archived.revision,
    false,
  );
  expect((await worker.sdk.tasks.leases(workspaceId, third.cardId)).items).toEqual([
    expect.objectContaining({ id: activeThird.lease?.id, endReason: "archived" }),
  ]);
  await expect(
    worker.sdk.tasks.renew(workspaceId, { items: [{ cardId: third.cardId, ...authority(activeThird.lease) }] }),
  ).rejects.toMatchObject({ status: 409 });
});

it("renews a batch atomically and honors blocking dependencies across boards of one workspace", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
  const { workspace, input } = await board();
  const { workspaceId, boardId, listId } = input;
  const performer = await agent("Batch worker", workspaceId);
  const session = await performer.sdk.sessions.start(workspaceId);
  const otherBoard = await host.client.createKanbanItem({ workspaceId, kind: "board" }, "Another board");
  const otherList = await host.client.createKanbanItem({ workspaceId, boardId: otherBoard.id, kind: "list" }, "Queue");
  const first = await host.tasks.create(workspaceId, { boardId, listId, title: "First" });
  const second = await host.tasks.create(workspaceId, {
    boardId: otherBoard.id,
    listId: otherList.id,
    title: "Second",
  });
  await host.client.changeCard({ workspaceId, boardId, cardId: first.cardId }, 1, {
    type: "dependency.create",
    relationship: "blocks",
    targetId: second.cardId,
  });
  await expect(
    performer.sdk.tasks.claim(workspace.id, second.cardId, { revision: 1, sessionId: session.id }),
  ).rejects.toMatchObject({ response: { error: { code: "TASK_DEPENDENCIES_BLOCKED" } } });
  const activeFirst = await performer.sdk.tasks.claim(workspaceId, first.cardId, {
    revision: 1,
    sessionId: session.id,
  });
  const initialDeadline = activeFirst.lease?.expiresAt;
  vi.setSystemTime(new Date("2026-12-08T12:00:02Z"));
  await expect(
    performer.sdk.tasks.renew(workspaceId, {
      items: [
        { cardId: first.cardId, ...authority(activeFirst.lease) },
        { cardId: second.cardId, leaseId: randomUUID(), sessionId: session.id },
      ],
    }),
  ).rejects.toMatchObject({ status: 409 });
  expect((await performer.sdk.tasks.get(workspaceId, first.cardId)).lease?.expiresAt).toBe(initialDeadline);
  await performer.sdk.sessions.end(workspaceId, session.id, session.revision);
  const available = await performer.sdk.tasks.get(workspaceId, first.cardId);
  expect(available).toMatchObject({ state: "available", lease: null });
  const secondSession = await performer.sdk.sessions.start(workspaceId);
  const recovered = await performer.sdk.tasks.claim(workspaceId, first.cardId, {
    revision: available.revision,
    sessionId: secondSession.id,
  });
  expect(recovered.lease?.id).not.toBe(activeFirst.lease?.id);
  expect((await performer.sdk.tasks.leases(workspaceId, first.cardId)).items[0]).toMatchObject({
    id: activeFirst.lease?.id,
    endReason: "session_ended",
  });
});

it("transfers authority only after acceptance, supports explicit contributors, and records human review", async () => {
  const { input } = await board();
  const { workspaceId, boardId, listId } = input;
  const alice = await agent("Alice", workspaceId);
  const bob = await agent("Bob", workspaceId);
  const person = await host.client.createParticipant({
    type: "human",
    name: "Reviewer",
    memberships: [{ workspaceId, role: "editor" }],
  });
  const credential = await host.client.issueParticipantCredential(person.id, person.revision);
  const reviewer = new AgentTrace({ baseUrl, token: credential.token });
  const [aliceSession, bobSession] = await Promise.all([
    alice.sdk.sessions.start(workspaceId),
    bob.sdk.sessions.start(workspaceId),
  ]);
  const task = await host.tasks.create(workspaceId, {
    boardId,
    listId,
    title: "Shared task",
    requirements: ["Keep the API compatible"],
    desiredCapabilities: ["typescript"],
  });
  expect((await bob.sdk.tasks.available(workspaceId, { capability: "typescript" })).items).toContainEqual(
    expect.objectContaining({ cardId: task.cardId, desiredCapabilities: ["typescript"] }),
  );
  expect((await bob.sdk.tasks.list(workspaceId, { capability: "python" })).items).toEqual([]);
  const assigned = await host.tasks.command(workspaceId, task.cardId, {
    action: "assign",
    actorId: alice.actor.id,
    revision: task.revision,
  });
  await expect(
    bob.sdk.tasks.claim(workspaceId, task.cardId, { revision: assigned.revision, sessionId: bobSession.id }),
  ).rejects.toMatchObject({ response: { error: { code: "TASK_UNAVAILABLE" } } });
  const claimed = await alice.sdk.tasks.claim(workspaceId, task.cardId, {
    revision: assigned.revision,
    sessionId: aliceSession.id,
  });
  const aliceLease = authority(claimed.lease);
  const contribution = {
    action: "contribute" as const,
    progress: 64,
    sessionId: bobSession.id,
    leaseId: aliceLease.leaseId,
  };
  await expect(
    bob.sdk.tasks.command(workspaceId, task.cardId, { ...contribution, revision: claimed.revision }),
  ).rejects.toMatchObject({ status: 403 });
  const added = await alice.sdk.tasks.command(workspaceId, task.cardId, {
    action: "set_collaborator",
    actorId: bob.actor.id,
    role: "contributor",
    revision: claimed.revision,
    ...aliceLease,
  });
  const contributed = await bob.sdk.tasks.command(workspaceId, task.cardId, {
    ...contribution,
    revision: added.revision,
  });
  expect(contributed).toMatchObject({ progress: 64, lease: { actorId: alice.actor.id } });
  const offered = await alice.sdk.tasks.command(workspaceId, task.cardId, {
    action: "delegate",
    actorId: bob.actor.id,
    revision: contributed.revision,
    ...aliceLease,
  });
  expect(offered).toMatchObject({
    delegation: { fromActorId: alice.actor.id, toActorId: bob.actor.id },
    lease: { actorId: alice.actor.id },
  });
  expect((await bob.sdk.coordination.sync(workspaceId, { privateAfter: 0 })).private.items).toContainEqual(
    expect.objectContaining({ type: "task.delegate", entityId: task.cardId }),
  );
  expect((await reviewer.coordination.sync(workspaceId, { privateAfter: 0 })).private.items).toEqual([]);
  const transferred = await bob.sdk.tasks.command(workspaceId, task.cardId, {
    action: "accept_delegation",
    delegationId: offered.delegation!.id,
    revision: offered.revision,
    sessionId: bobSession.id,
  });
  expect(transferred).toMatchObject({ progress: 64, delegation: null, lease: { actorId: bob.actor.id } });
  expect(transferred.lease?.id).not.toBe(aliceLease.leaseId);
  await expect(
    alice.sdk.tasks.command(workspaceId, task.cardId, {
      action: "release",
      revision: transferred.revision,
      ...aliceLease,
    }),
  ).rejects.toMatchObject({ response: { error: { code: "LEASE_UNAVAILABLE" } } });

  const pending = await bob.sdk.tasks.command(workspaceId, task.cardId, {
    action: "request_review",
    reviewerId: person.id,
    result: "Ready for inspection",
    revision: transferred.revision,
    ...authority(transferred.lease),
  });
  expect(pending).toMatchObject({ state: "ready_for_review", review: { reviewerId: person.id }, lease: null });
  await expect(
    bob.sdk.tasks.command(workspaceId, task.cardId, {
      action: "review",
      decision: "approve",
      reason: "Self review",
      revision: pending.revision,
    }),
  ).rejects.toMatchObject({ status: 403 });
  const returned = await reviewer.tasks.command(workspaceId, task.cardId, {
    action: "review",
    decision: "return",
    reason: "Add follow-up evidence",
    revision: pending.revision,
  });
  expect(returned).toMatchObject({ state: "available", assignedActorId: bob.actor.id, review: null });
  const retried = await bob.sdk.tasks.claim(workspaceId, task.cardId, {
    revision: returned.revision,
    sessionId: bobSession.id,
  });
  const pendingAgain = await bob.sdk.tasks.command(workspaceId, task.cardId, {
    action: "request_review",
    reviewerId: person.id,
    result: "Updated",
    revision: retried.revision,
    ...authority(retried.lease),
  });
  const approved = await reviewer.tasks.command(workspaceId, task.cardId, {
    action: "review",
    decision: "approve",
    reason: "Verified",
    revision: pendingAgain.revision,
  });
  expect(approved).toMatchObject({ state: "completed", result: "Updated", review: null });
  expect((await host.tasks.leases(workspaceId, task.cardId)).items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ actorId: alice.actor.id, endReason: "transferred" }),
      expect.objectContaining({ actorId: bob.actor.id, endReason: "review_requested" }),
    ]),
  );
});
