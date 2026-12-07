import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentTrace } from "../../../packages/sdk/src/sdk.js";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

it("shares a workspace across execution hosts and confines bindings and sessions to granted participants", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "trace-execution-hosts-"));
  const app = await createApp({ dataDir, port: 0 });
  try {
    const baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const host = await AgentTrace.connect({ baseUrl, token: readHostToken(dataDir) });
    const atlas = await host.workspaces.create({ name: "Atlas" });
    const other = await host.workspaces.create({ name: "Other" });
    const createAgent = async (name: string, role: "editor" | "viewer") => {
      const actor = await host.client.createParticipant({
        type: "agent",
        name,
        memberships: [{ workspaceId: atlas.id, role }],
      });
      const { token } = await host.client.issueParticipantCredential(actor.id, actor.revision);
      return AgentTrace.connect({ baseUrl, token });
    };
    const alice = await createAgent("Alice", "editor");
    const bob = await createAgent("Bob", "viewer");
    const linux = await host.executionHosts.create({ name: "Linux", platform: "posix" });
    const windows = await host.executionHosts.create({ name: "Windows", platform: "win32" });
    const secondLinux = await host.executionHosts.create({ name: "Other Linux", platform: "posix" });
    const linuxOptions = { hostId: linux.id };
    const winOptions = { hostId: windows.id };
    await host.executionHosts.setGrant(linux.id, alice.actor!.id, true);
    await host.executionHosts.setGrant(windows.id, bob.actor!.id, true);

    const key = randomUUID();
    const binding = await host.bindings.create(atlas.id, "/projects/atlas/", { ...linuxOptions, key });
    expect(binding).toMatchObject({ hostId: linux.id, path: "/projects/atlas" });
    expect(await host.bindings.create(atlas.id, "/projects/atlas/", { ...linuxOptions, key })).toEqual(binding);
    await expect(host.bindings.create(atlas.id, "/projects/atlas/", { ...winOptions, key })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      host.bindings.create(atlas.id, "/projects/atlas/", { hostId: secondLinux.id, key }),
    ).rejects.toMatchObject({
      status: 409,
    });
    await expect(host.bindings.create(other.id, "/projects/atlas", linuxOptions)).rejects.toMatchObject({
      status: 409,
    });
    await host.bindings.create(other.id, "/projects/atlas", { hostId: secondLinux.id });
    const winBinding = await host.bindings.create(atlas.id, "C:/TEAM/Atlas/", winOptions);

    expect(await alice.workspaces.resolve("/projects/atlas/src", linuxOptions)).toMatchObject({
      workspace: { id: atlas.id },
      binding,
      match: "ancestor",
    });
    expect(await bob.workspaces.resolve("c:\\team\\ATLAS\\src", winOptions)).toMatchObject({
      workspace: { id: atlas.id },
      binding: winBinding,
      match: "ancestor",
    });
    expect(await host.workspaces.resolve("/projects/atlas", { hostId: secondLinux.id })).toMatchObject({
      workspace: { id: other.id },
      match: "exact",
    });
    await expect(alice.workspaces.resolve("/projects/atlas")).rejects.toMatchObject({ status: 404 });
    await expect(alice.workspaces.resolve("C:/TEAM/Atlas", winOptions)).rejects.toMatchObject({ status: 404 });
    await expect(bob.workspaces.resolve("\\team\\Atlas", winOptions)).rejects.toMatchObject({ status: 400 });
    await expect(bob.workspaces.resolve("C:/TEAM/Atlas-suffix", winOptions)).rejects.toMatchObject({ status: 404 });
    await expect(alice.bindings.get(atlas.id, winBinding.id)).rejects.toMatchObject({ status: 404 });
    await expect(alice.bindings.archive(atlas.id, winBinding.id, winBinding.revision)).rejects.toMatchObject({
      status: 404,
    });
    await expect(bob.bindings.create(atlas.id, "C:/other", winOptions)).rejects.toMatchObject({ status: 403 });
    await expect(bob.executionHosts.create({ name: "Unauthorized", platform: "posix" })).rejects.toMatchObject({
      status: 403,
    });
    await expect(bob.executionHosts.setGrant(linux.id, bob.actor!.id, true)).rejects.toMatchObject({ status: 403 });
    expect((await alice.bindings.list(atlas.id)).items).toEqual([binding]);
    expect((await bob.bindings.list(atlas.id)).items).toEqual([winBinding]);
    expect((await alice.executionHosts.list()).items.filter(({ local }) => !local)).toEqual([linux]);

    const sessionKey = randomUUID();
    const session = await alice.sessions.start(atlas.id, { ...linuxOptions, key: sessionKey });
    expect(session).toMatchObject({ hostId: linux.id, actorId: alice.actor!.id });
    await expect(alice.sessions.start(atlas.id, winOptions)).rejects.toMatchObject({ status: 404 });
    await expect(alice.sessions.start(other.id, linuxOptions)).rejects.toMatchObject({ status: 404 });
    await host.executionHosts.setGrant(linux.id, alice.actor!.id, false);
    await expect(alice.sessions.start(atlas.id, { ...linuxOptions, key: sessionKey })).rejects.toMatchObject({
      status: 404,
    });
    await expect(alice.workspaces.resolve("/projects/atlas", linuxOptions)).rejects.toMatchObject({ status: 404 });
    expect(await alice.workspaces.get(atlas.id)).toMatchObject({ id: atlas.id });
    expect(await host.sessions.get(atlas.id, session.id)).toMatchObject({ state: "ended", hostId: linux.id });
    const history = await host.history.list(atlas.id);
    const ended = history.items.find(({ type, entityId }) => type === "session.ended" && entityId === session.id);
    expect(ended?.actorId).toBe(host.actor!.id);
    expect((await host.executionHosts.grants(linux.id)).items).toEqual([
      expect.objectContaining({ actorId: alice.actor!.id, revokedAt: expect.any(String) }),
    ]);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
