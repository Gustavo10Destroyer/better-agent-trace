import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { EventEnvelope } from "@agent-trace/contracts";
import { connectAgent } from "../../test-support/src/connected-agent.js";
import { createApp } from "../../../apps/server/src/app.js";
import { readHostToken } from "../../../apps/server/src/infra/database.js";
import { AgentTrace } from "../src/sdk.js";
import { WakeDispatcher, type WakeAuditEntry, type WakeRequest } from "../src/wake.js";

let directory: string;
let app: Awaited<ReturnType<typeof createApp>>;
let baseUrl: string;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-wake-"));
  app = await createApp({ dataDir: directory, port: 0 });
  baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
});

afterEach(async () => {
  await app.close();
  rmSync(directory, { recursive: true, force: true });
});

function event(
  workspaceId: string,
  actorId: string,
  overrides: Partial<EventEnvelope> & { payload?: EventEnvelope["payload"] } = {},
): EventEnvelope {
  return {
    eventId: randomUUID(),
    workspaceId,
    sequence: 1,
    type: "inbox.changed",
    version: 1,
    actorId,
    sessionId: null,
    entityId: randomUUID(),
    occurredAt: new Date(0).toISOString(),
    payload: {},
    ...overrides,
  };
}

async function workspaceWithTwoAgents() {
  const host = await AgentTrace.connect({ baseUrl, token: readHostToken(directory) });
  const workspace = await host.workspaces.create({ name: "Wake workspace" });
  const first = await host.actors.register({ name: "Wake sender" });
  const second = await host.actors.register({ name: "Wake recipient" });
  const sender = new AgentTrace({ baseUrl, token: first.token });
  const recipient = new AgentTrace({ baseUrl, token: second.token });
  await Promise.all([sender.ready(), recipient.ready()]);
  return { host, workspace, first, second, sender, recipient };
}

it("wakes a recipient for a direct message and marks its context available", async () => {
  const { workspace, sender, recipient } = await workspaceWithTwoAgents();
  const stopSender = await connectAgent(sender.client, workspace.id);
  const stopRecipient = await connectAgent(recipient.client, workspace.id);
  const room = await sender.channels.create(workspace.id, { kind: "direct", participantId: recipient.actor!.id });
  const wakeRequests: WakeRequest[] = [];
  const audit: WakeAuditEntry[] = [];
  const dispatcher = new WakeDispatcher({
    sdk: recipient,
    workspaceId: workspace.id,
    target: { sessionKey: "root-conversation" },
    wake: (request) => {
      wakeRequests.push(request);
    },
    onAudit: (entry) => audit.push(entry),
  });
  try {
    await dispatcher.start();
    const sent = await sender.messages.send(workspace.id, room.id, {
      markdown: "Private body that must not reach the wake notice.",
      priority: "normal",
    });
    await expect.poll(() => wakeRequests.length).toBe(1);
    expect(wakeRequests[0]).toMatchObject({
      workspaceId: workspace.id,
      sessionKey: "root-conversation",
      reason: "direct_message",
      actorId: sender.actor!.id,
      type: "inbox.changed",
    });
    expect(JSON.stringify(wakeRequests)).not.toContain(sent.markdown);
    expect(JSON.stringify(wakeRequests)).not.toContain(room.id);
    await expect
      .poll(async () => (await recipient.messages.inbox(workspace.id, { pending: true })).items[0]?.stage)
      .toBe("context_available");
    expect(audit).toMatchObject([{ outcome: "woken", contextAvailable: 1, sessionKey: "root-conversation" }]);

    await expect
      .poll(async () => (await recipient.messages.inbox(workspace.id)).items[0]?.contextAvailableAt)
      .not.toBeNull();
  } finally {
    await dispatcher.stop();
    stopSender();
    stopRecipient();
  }
});

it("answers in the reverse direction after both agents wake from the real server", async () => {
  const { workspace, sender, recipient } = await workspaceWithTwoAgents();
  const stopSender = await connectAgent(sender.client, workspace.id);
  const stopRecipient = await connectAgent(recipient.client, workspace.id);
  const room = await sender.channels.create(workspace.id, { kind: "direct", participantId: recipient.actor!.id });
  const recipientWakes: WakeRequest[] = [];
  const senderWakes: WakeRequest[] = [];
  let recipientContext: { workspace: { id: string }; actor: { id: string } } | undefined;
  let replyId: string | undefined;

  const recipientDispatcher = new WakeDispatcher({
    sdk: recipient,
    workspaceId: workspace.id,
    target: { sessionKey: "recipient-root" },
    wake: async (request) => {
      recipientWakes.push(request);
      recipientContext = await recipient.coordination.getContext(workspace.id);
      const inbox = await recipient.messages.inbox(workspace.id, { pending: true, includeBody: true });
      const item = inbox.items.find((entry) => entry.message.authorId === sender.actor!.id);
      if (!item) throw new Error("The recipient did not receive the sender message.");
      replyId = (await recipient.messages.send(workspace.id, room.id, { markdown: "Reply from the recipient." })).id;
      await recipient.messages.acknowledge(workspace.id, item.id, { stage: "acknowledged" });
    },
  });
  const senderDispatcher = new WakeDispatcher({
    sdk: sender,
    workspaceId: workspace.id,
    target: { sessionKey: "sender-root" },
    wake: async (request) => {
      senderWakes.push(request);
      const inbox = await sender.messages.inbox(workspace.id, { pending: true, includeBody: true });
      const item = inbox.items.find((entry) => entry.message.id === replyId);
      if (!item) throw new Error("The sender did not receive the reply.");
      await sender.messages.acknowledge(workspace.id, item.id, { stage: "acknowledged" });
    },
  });
  try {
    await Promise.all([recipientDispatcher.start(), senderDispatcher.start()]);
    const sent = await sender.messages.send(workspace.id, room.id, { markdown: "Are you available?" });

    await expect.poll(async () => (await sender.messages.inbox(workspace.id)).items[0]?.stage).toBe("acknowledged");
    expect(recipientWakes).toMatchObject([{ reason: "direct_message", actorId: sender.actor!.id }]);
    expect(senderWakes).toMatchObject([{ reason: "direct_message", actorId: recipient.actor!.id }]);
    expect(recipientContext).toMatchObject({ workspace: { id: workspace.id }, actor: { id: recipient.actor!.id } });

    const recipientInbox = await recipient.messages.inbox(workspace.id);
    expect(recipientInbox.items).toMatchObject([
      { id: sent.id, stage: "acknowledged", acknowledgedAt: expect.any(String) },
    ]);
    const history = await sender.messages.history(workspace.id, room.id, { includeBody: true });
    expect(history.items).toHaveLength(2);
    expect(history.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: sent.id, markdown: "Are you available?" }),
        expect.objectContaining({
          id: replyId,
          markdown: "Reply from the recipient.",
          authorId: recipient.actor!.id,
        }),
      ]),
    );
  } finally {
    await Promise.all([recipientDispatcher.stop(), senderDispatcher.stop()]);
    stopSender();
    stopRecipient();
  }
});

it("does not wake for an offline recipient because the send is rejected", async () => {
  const { workspace, sender, recipient } = await workspaceWithTwoAgents();
  const room = await sender.channels.create(workspace.id, { kind: "direct", participantId: recipient.actor!.id });
  const stopSender = await connectAgent(sender.client, workspace.id);
  const audit: WakeAuditEntry[] = [];
  const woken: WakeRequest[] = [];
  const dispatcher = new WakeDispatcher({
    sdk: recipient,
    workspaceId: workspace.id,
    target: { sessionKey: "root-conversation" },
    wake: (request) => {
      woken.push(request);
    },
    onAudit: (entry) => audit.push(entry),
  });
  try {
    await expect(sender.messages.send(workspace.id, room.id, { markdown: "Are you there?" })).rejects.toMatchObject({
      status: 409,
      response: { error: { code: "MESSAGE_AGENT_OFFLINE" } },
    });
    expect(audit).toEqual([]);

    await dispatcher.start();
    await sender.messages.send(workspace.id, room.id, { markdown: "Now that you are listening." });
    await expect.poll(() => audit).toMatchObject([{ outcome: "woken" }]);
    expect(woken).toMatchObject([{ reason: "direct_message" }]);
  } finally {
    await dispatcher.stop();
    stopSender();
  }
});

it("filters attention, duplicates, cooldowns, depth and rate before waking", async () => {
  const { workspace, first, recipient } = await workspaceWithTwoAgents();
  await recipient.ready();
  const wake: WakeRequest[] = [];
  const audit: WakeAuditEntry[] = [];
  let now = 1_000;
  const dispatcher = new WakeDispatcher({
    sdk: recipient,
    workspaceId: workspace.id,
    target: { sessionKey: "target" },
    wake: (request) => {
      wake.push(request);
    },
    attention: "addressed",
    maxDepth: 2,
    maxPerMinute: 4,
    cooldownMs: 2_000,
    revalidate: false,
    now: () => now,
    onAudit: (entry) => audit.push(entry),
  });
  const other = randomUUID();
  try {
    await dispatcher.ingest(event(workspace.id, first.actor.id, { payload: { priority: "normal" } }));
    await dispatcher.ingest(event(workspace.id, first.actor.id, { payload: { priority: "high" } }));
    expect(wake).toHaveLength(1);

    now += 2_000;
    const duplicate = event(workspace.id, first.actor.id, { payload: { mentioned: true } });
    await dispatcher.ingest(duplicate);
    await dispatcher.ingest(duplicate);
    expect(wake).toHaveLength(2);

    now += 1_000;
    await dispatcher.ingest(event(workspace.id, first.actor.id, { payload: { mentioned: true } }));
    expect(wake).toHaveLength(2);

    now += 1_000;
    await dispatcher.ingest(event(workspace.id, other, { payload: { mentioned: true, automationDepth: 3 } }));
    await dispatcher.ingest(event(workspace.id, other, { payload: { mentioned: true } }));
    expect(wake).toHaveLength(3);

    now += 1_000;
    await dispatcher.ingest(event(workspace.id, randomUUID(), { payload: { mentioned: true } }));
    expect(wake).toHaveLength(4);

    await dispatcher.ingest(event(workspace.id, randomUUID(), { payload: { mentioned: true } }));
    expect(wake).toHaveLength(4);

    now += 60_000;
    await dispatcher.ingest(event(workspace.id, other, { payload: { mentioned: true } }));
    expect(wake).toHaveLength(5);
    expect(audit.map(({ outcome }) => outcome)).toEqual([
      "attention_filtered",
      "woken",
      "woken",
      "deduplicated",
      "cooldown",
      "depth_limited",
      "woken",
      "woken",
      "rate_limited",
      "woken",
    ]);
  } finally {
    await dispatcher.stop();
  }
});

it("ignores causes from the recipient itself and reports skipped delivery", async () => {
  const { workspace, second, recipient } = await workspaceWithTwoAgents();
  await recipient.ready();
  const wake: WakeRequest[] = [];
  const audit: WakeAuditEntry[] = [];
  const dispatcher = new WakeDispatcher({
    sdk: recipient,
    workspaceId: workspace.id,
    target: { sessionKey: "target" },
    wake: (request) => {
      wake.push(request);
      return "skipped";
    },
    revalidate: false,
    onAudit: (entry) => audit.push(entry),
  });
  try {
    await dispatcher.ingest(event(workspace.id, second.actor!.id, { payload: { direct: true } }));
    await dispatcher.ingest(event(workspace.id, randomUUID(), { payload: { direct: true } }));
    expect(wake).toHaveLength(1);
    expect(audit.map(({ outcome }) => outcome)).toEqual(["skipped", "skipped"]);
    expect(audit[0]?.detail).toMatch(/caused by this agent/);
  } finally {
    await dispatcher.stop();
  }
});
