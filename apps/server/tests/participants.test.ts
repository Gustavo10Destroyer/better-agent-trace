import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { AgentTraceClient } from "../../../packages/client/src/index.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

it("authenticates humans with workspace roles and isolates directory, search and management access", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "trace-participant-human-"));
  const app = await createApp({ dataDir, port: 0 });
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = new AgentTraceClient(url, readHostToken(dataDir));
    const shared = await host.createWorkspace({ name: "Projeto compartilhado" });
    const hidden = await host.createWorkspace({ name: "Projeto privado" });
    await host.createBinding(hidden.id, join(dataDir, "private"));
    const human = await host.createParticipant({
      type: "human",
      name: "Joana",
      identifier: "joana",
      memberships: [{ workspaceId: shared.id, role: "viewer" }],
    });
    const { participant, token } = await host.issueParticipantCredential(human.id, human.revision);
    expect(participant.hasCredential).toBe(true);
    const person = new AgentTraceClient(url, token);
    expect(await person.me()).toMatchObject({ id: human.id, isHost: false });
    expect((await person.capabilities()).permissions).toMatchObject({ purge: false, moderate: false });
    expect((await person.workspaces()).items.map(({ id }) => id)).toEqual([shared.id]);
    expect((await person.search({ q: "Projeto" })).items.map(({ id }) => id)).toEqual([shared.id]);
    await expect(person.workspace(hidden.id)).rejects.toMatchObject({ status: 404 });
    await expect(person.resolveWorkspace(join(dataDir, "private"))).rejects.toMatchObject({ status: 404 });
    await expect(person.participants("human")).rejects.toMatchObject({ status: 403 });
    const autonomous = await new AgentTraceClient(url).registerAgent({ name: "Autonomous" });
    const autonomousClient = new AgentTraceClient(url, autonomous.token);
    expect(await autonomousClient.me()).toMatchObject({ id: autonomous.actor.id, limitedToWorkspaces: true });
    expect((await autonomousClient.workspaces()).items).toEqual([]);
    await expect(autonomousClient.kanbanSnapshot(hidden.id)).rejects.toMatchObject({ status: 404 });
    await expect(person.createKanbanItem({ workspaceId: shared.id, kind: "board" }, "Blocked")).rejects.toMatchObject({
      status: 403,
    });

    const login = await fetch(`${url}/api/v1/auth/host`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: url },
      body: JSON.stringify({ token }),
    });
    expect(login.ok).toBe(true);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const browser = async () => fetch(`${url}/api/v1/actors/me`, { headers: { Cookie: cookie } });
    expect(await (await browser()).json()).toMatchObject({ id: human.id });
    const updated = await host.editParticipant(human.id, {
      name: human.name,
      revision: participant.revision,
      limitedToWorkspaces: true,
      memberships: [{ workspaceId: shared.id, role: "editor" }],
    });
    expect(await person.createKanbanItem({ workspaceId: shared.id, kind: "board" }, "Allowed")).toMatchObject({
      title: "Allowed",
    });
    await expect(person.createWorkspace({ name: "Blocked" })).rejects.toMatchObject({ status: 403 });
    const disabled = await host.setParticipantActive(human.id, updated.revision, false);
    expect(disabled).toMatchObject({ hasCredential: false, deactivatedAt: expect.any(String) });
    expect((await browser()).status).toBe(401);
    const enabled = await host.setParticipantActive(human.id, disabled.revision, true);
    await expect(person.me()).rejects.toMatchObject({ status: 401 });
    const renewed = await host.issueParticipantCredential(human.id, enabled.revision);
    expect(await new AgentTraceClient(url, renewed.token).me()).toMatchObject({ id: human.id });
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

it("publishes real agent presence, revokes live access and recovers the same manual identity", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "trace-participant-agent-"));
  const app = await createApp({ dataDir, port: 0 });
  const close: (() => void)[] = [];
  try {
    const url = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = new AgentTraceClient(url, readHostToken(dataDir));
    const workspace = await host.createWorkspace({ name: "Workspace" });
    const other = await host.createWorkspace({ name: "Isolated" });
    const owner = await host.createParticipant({ type: "human", name: "Responsible" });
    const agent = await host.createParticipant({
      type: "agent",
      name: "Reviewer",
      integration: "OpenCode",
      description: "Review",
      ownerId: owner.id,
      memberships: [{ workspaceId: workspace.id, role: "editor" }],
    });
    const auth = await host.issueParticipantCredential(agent.id, agent.revision);
    const client = new AgentTraceClient(url, auth.token);
    const flags = new Map<string, boolean>();
    const { sequence } = await host.workspaceCursor(workspace.id);
    for (const [source, label] of [
      [host, "host"],
      [client, "agent"],
    ] as const) {
      close.push(
        source.watchWorkspace(workspace.id, {
          after: sequence,
          onEvents: () => {},
          onReset: async () => (await source.workspaceCursor(workspace.id)).sequence,
          ...(label === "host"
            ? {
                onPresence: (actors) =>
                  flags.set(
                    "online",
                    actors.some(({ id }) => id === agent.id),
                  ),
              }
            : {}),
        }),
      );
    }
    await expect.poll(() => flags.get("online")).toBe(true);
    const session = await client.startSession(workspace.id);
    expect(session.actorId).toBe(agent.id);
    await expect(client.kanbanSnapshot(other.id)).rejects.toMatchObject({ status: 404 });
    expect(await host.participant(agent.id)).toMatchObject({
      ownerId: owner.id,
      integration: "OpenCode",
      lastConnectedAt: expect.any(String),
      lastActivityAt: expect.any(String),
    });
    const revoked = await host.revokeParticipantCredential(agent.id, auth.participant.revision);
    await expect.poll(() => flags.get("online")).toBe(false);
    await expect(client.me()).rejects.toMatchObject({ status: 401 });
    const reissued = await host.issueParticipantCredential(agent.id, revoked.revision);
    expect(await new AgentTraceClient(url, reissued.token).me()).toMatchObject({ id: agent.id });
    expect((await host.participants("agent")).items.map(({ id }) => id)).toEqual([agent.id]);
    await host.editParticipant(agent.id, {
      name: agent.name,
      revision: reissued.participant.revision,
      limitedToWorkspaces: true,
      memberships: [],
    });
    expect(await host.session(workspace.id, session.id)).toMatchObject({ state: "ended" });
  } finally {
    for (const stop of close) stop();
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
