import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentTrace } from "../../../packages/sdk/src/sdk.js";
import { collectGitContext } from "../../../packages/sdk/src/git-context.js";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

let app: Awaited<ReturnType<typeof createApp>>;
let dataDir: string;
let host: AgentTrace;
const baseUrl = "http://127.0.0.1:4310";

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "trace-reservations-"));
  app = await createApp({ dataDir, port: 4310, resourceLeaseDuration: 1000 });
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const response = await app.inject({
      method: init.method === "PATCH" ? "PATCH" : init.method === "POST" ? "POST" : "GET",
      url: url.pathname + url.search,
      headers: { host: url.host, ...Object.fromEntries(new Headers(init.headers)) },
      ...(typeof init.body === "string" ? { payload: init.body } : {}),
    });
    return new Response(response.payload, { status: response.statusCode });
  });
  host = new AgentTrace({ baseUrl, token: readHostToken(dataDir) });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function participant(workspaceId: string, name: string, role: "editor" | "viewer" = "editor") {
  const actor = await host.client.createParticipant({ name, type: "agent", memberships: [{ workspaceId, role }] });
  const { token } = await host.client.issueParticipantCredential(actor.id, actor.revision);
  return { id: actor.id, sdk: new AgentTrace({ baseUrl, token }) };
}

it("compares paths across execution hosts and rolls back a whole bundle on a conflict", async () => {
  const workspace = await host.workspaces.create({ name: "Shared workspace" });
  const outside = await host.workspaces.create({ name: "Separate workspace" });
  const first = await participant(workspace.id, "Alice");
  const second = await participant(workspace.id, "Bob");
  const viewer = await participant(workspace.id, "Observer", "viewer");
  const outsider = await participant(outside.id, "External agent");
  const linux = await host.executionHosts.create({ name: "Linux", platform: "posix" });
  const windows = await host.executionHosts.create({ name: "Windows", platform: "win32" });
  await host.executionHosts.setGrant(linux.id, first.id, true);
  await host.executionHosts.setGrant(windows.id, second.id, true);
  const firstSession = await first.sdk.sessions.start(workspace.id, { hostId: linux.id });
  const secondSession = await second.sdk.sessions.start(workspace.id, { hostId: windows.id });
  const repo = await host.resources.registerRepository(workspace.id, {
    key: "project",
    name: "Project",
    pathCase: "insensitive",
  });
  expect((await viewer.sdk.resources.repositories(workspace.id)).items).toEqual([repo]);
  await expect(outsider.sdk.resources.repositories(workspace.id)).rejects.toMatchObject({ status: 404 });
  const key = randomUUID();
  const exclusive = {
    mode: "exclusive" as const,
    sessionId: firstSession.id,
    resources: [{ kind: "directory" as const, repositoryId: repo.id, key: "Src\\Components" }],
  };
  const reserved = await first.sdk.resources.reserve(workspace.id, exclusive, { key });
  expect(reserved.resources).toEqual([{ kind: "directory", key: "src/components", repositoryId: repo.id }]);
  expect(await first.sdk.resources.reserve(workspace.id, exclusive, { key })).toEqual(reserved);
  const batch = {
    mode: "shared" as const,
    resources: [
      { kind: "service" as const, key: "redis" },
      { kind: "file" as const, repositoryId: repo.id, key: "src/components/ui.ts" },
    ],
  };
  const check = await viewer.sdk.resources.conflicts(workspace.id, batch);
  expect(check.conflicts).toMatchObject([{ reservationId: reserved.id, blocking: true }]);
  await expect(
    second.sdk.resources.reserve(workspace.id, { ...batch, sessionId: secondSession.id }),
  ).rejects.toMatchObject({
    status: 409,
    response: { error: { code: "RESOURCE_CONFLICT" } },
  });
  await expect(
    second.sdk.resources.reserve(workspace.id, { ...batch, sessionId: secondSession.id }),
  ).rejects.toMatchObject({
    status: 409,
  });
  expect((await first.sdk.coordination.sync(workspace.id, { privateAfter: 0 })).private.items).toMatchObject([
    { type: "reservation.conflict", entityId: reserved.id, actorId: second.id, payload: {} },
  ]);
  expect((await viewer.sdk.coordination.sync(workspace.id, { privateAfter: 0 })).private.items).toEqual([]);
  expect((await host.resources.list(workspace.id, { state: "history" })).items).toEqual([reserved]);
  const advisory = await second.sdk.resources.reserve(workspace.id, {
    ...batch,
    mode: "advisory",
    sessionId: secondSession.id,
  });
  expect(advisory.mode).toBe("advisory");
  await expect(second.sdk.resources.release(workspace.id, reserved.id)).rejects.toMatchObject({ status: 403 });
  await expect(host.resources.release(workspace.id, reserved.id)).rejects.toMatchObject({ status: 422 });
  const released = await host.resources.release(workspace.id, reserved.id, { reason: "Handoff completed." });
  expect(released).toMatchObject({ endReason: "administrative", detail: "Handoff completed." });
  const shared = await second.sdk.resources.reserve(workspace.id, { ...batch, sessionId: secondSession.id });
  expect(shared.mode).toBe("shared");
});

it("grants one concurrent exclusive reservation and recovers the resources past their deadline", async () => {
  vi.setSystemTime(new Date("2026-12-07T13:00:00Z"));
  const workspace = await host.workspaces.create({ name: "Shared service" });
  const first = await participant(workspace.id, "First");
  const second = await participant(workspace.id, "Second");
  const firstSession = await first.sdk.sessions.start(workspace.id);
  const secondSession = await second.sdk.sessions.start(workspace.id);
  const request = { mode: "exclusive" as const, resources: [{ kind: "database" as const, key: "dev" }] };
  const candidates = [
    { ...first, session: firstSession },
    { ...second, session: secondSession },
  ];
  const outcomes = await Promise.allSettled(
    candidates.map(({ sdk, session }) => sdk.resources.reserve(workspace.id, { ...request, sessionId: session.id })),
  );
  const winnerIndex = outcomes.findIndex((result) => result.status === "fulfilled");
  const winner = candidates[winnerIndex]!;
  const loser = candidates[1 - winnerIndex]!;
  expect(outcomes[1 - winnerIndex]).toMatchObject({ status: "rejected", reason: { status: 409 } });
  const reserved = (await host.resources.list(workspace.id)).items[0]!;
  expect(reserved.actorId).toBe(winner.id);
  vi.setSystemTime(new Date("2026-12-07T13:00:00.500Z"));
  const renewed = await winner.sdk.resources.renew(workspace.id, reserved.id);
  expect(renewed.expiresAt).toBe("2026-12-07T13:00:01.500Z");
  vi.setSystemTime(new Date("2026-12-07T13:00:00.750Z"));
  await expect(winner.sdk.client.renewReservations(workspace.id, [reserved.id, randomUUID()])).rejects.toMatchObject({
    status: 409,
  });
  expect((await winner.sdk.resources.list(workspace.id)).items[0]?.expiresAt).toBe(renewed.expiresAt);
  const renewedBatch = await winner.sdk.client.renewReservations(workspace.id, [reserved.id]);
  expect(renewedBatch).toEqual({
    serverTime: "2026-12-07T13:00:00.750Z",
    items: [{ id: reserved.id, acquiredAt: reserved.acquiredAt, expiresAt: "2026-12-07T13:00:01.750Z" }],
  });
  vi.setSystemTime(new Date("2026-12-07T13:00:02Z"));
  await expect(winner.sdk.resources.renew(workspace.id, reserved.id)).rejects.toMatchObject({ status: 409 });
  const recovered = await loser.sdk.resources.reserve(workspace.id, { ...request, sessionId: loser.session.id });
  expect((await host.resources.list(workspace.id)).items).toEqual([recovered]);
  expect((await host.resources.list(workspace.id, { state: "history" })).items).toHaveLength(2);
  await loser.sdk.sessions.end(workspace.id, loser.session.id, loser.session.revision);
  expect((await host.resources.list(workspace.id)).items).toEqual([]);
  await expect(loser.sdk.resources.renew(workspace.id, recovered.id)).rejects.toMatchObject({ status: 409 });
  await app.close();
  app = await createApp({ dataDir, port: 4310, resourceLeaseDuration: 1000 });
  const history = (await host.resources.list(workspace.id, { state: "history" })).items;
  expect(history.find(({ id }) => id === reserved.id)).toMatchObject({ endReason: "expired" });
  expect(history.find(({ id }) => id === recovered.id)).toMatchObject({ endReason: "session_ended" });
  const changes = (await host.coordination.sync(workspace.id, { after: 0 })).public.items;
  expect(
    changes
      .filter(({ type }) => type === "reservation.expired")
      .map(({ entityId }) => entityId)
      .sort(),
  ).toEqual([reserved.id, recovered.id].sort());
});

it("persists scoped access requests and lets only the holder record the decision", async () => {
  vi.setSystemTime(new Date("2026-12-07T13:00:00Z"));
  const workspace = await host.workspaces.create({ name: "Resource handoff" });
  const holder = await participant(workspace.id, "Holder");
  const requester = await participant(workspace.id, "Requester");
  const holderSession = await holder.sdk.sessions.start(workspace.id);
  const requesterSession = await requester.sdk.sessions.start(workspace.id);
  const input = { mode: "exclusive" as const, resources: [{ kind: "service" as const, key: "demo" }] };
  const lease = await holder.sdk.resources.reserve(workspace.id, { ...input, sessionId: holderSession.id });
  const reason = { reason: "Need the service for the next test." };
  const request = await requester.sdk.resources.requestAccess(workspace.id, lease.id, reason);
  expect(await requester.sdk.resources.requestAccess(workspace.id, lease.id, reason)).toEqual(request);
  expect((await holder.sdk.resources.accessRequests(workspace.id, { state: "pending" })).items).toEqual([request]);
  expect((await host.resources.accessRequests(workspace.id)).items).toEqual([]);
  expect((await holder.sdk.coordination.sync(workspace.id, { privateAfter: 0 })).private.items).toMatchObject([
    { type: "reservation.access_requested", entityId: request.id, payload: {} },
  ]);
  await expect(
    requester.sdk.resources.decideAccess(workspace.id, request.id, { decision: "approved" }),
  ).rejects.toMatchObject({
    status: 403,
  });
  const approval = { decision: "approved" as const, note: "Preparing to release the service." };
  const decision = await holder.sdk.resources.decideAccess(workspace.id, request.id, approval);
  expect(decision).toMatchObject({ state: "approved", note: approval.note });
  expect(await holder.sdk.resources.decideAccess(workspace.id, request.id, approval)).toEqual(decision);
  expect((await requester.sdk.resources.accessRequests(workspace.id)).items).toEqual([decision]);
  expect((await requester.sdk.coordination.sync(workspace.id, { privateAfter: 0 })).private.items).toMatchObject([
    { type: "reservation.access_decided", entityId: request.id, payload: {} },
  ]);
  await expect(
    requester.sdk.resources.reserve(workspace.id, { ...input, sessionId: requesterSession.id }),
  ).rejects.toMatchObject({ status: 409 });
  await holder.sdk.resources.release(workspace.id, lease.id);
  await expect(
    requester.sdk.resources.reserve(workspace.id, { ...input, sessionId: requesterSession.id }),
  ).resolves.toMatchObject({ actorId: requester.id });
});

it("reports local Git worktrees and compares their changes using the same repository scope as leases", async () => {
  const checkout = join(dataDir, "checkout");
  const alternate = join(dataDir, "project-worktree");
  mkdirSync(checkout);
  const git = (args: string[]) => execFileSync("git", args, { cwd: checkout, encoding: "utf8" }).trim();
  git(["init", "--initial-branch=main"]);
  mkdirSync(join(checkout, "src"));
  writeFileSync(join(checkout, "src", "view.ts"), "export const value = 1;\n");
  git(["add", "."]);
  git([
    "-c",
    "user.name=Agent Trace tests",
    "-c",
    "user.email=tests@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-m",
    "base",
  ]);
  const baseCommit = git(["rev-parse", "HEAD"]);
  git(["remote", "add", "origin", "https://example.invalid/project.git"]);
  git(["worktree", "add", "-b", "alternate", alternate]);
  writeFileSync(join(checkout, "src", "view.ts"), "export const value = 2;\n");
  writeFileSync(join(alternate, "src", "view.ts"), "export const value = 3;\n");
  const pullRequests = ["https://example.invalid/project/pull/12"];
  const [firstGit, secondGit] = await Promise.all([
    collectGitContext(join(checkout, "src"), { baseCommit, pullRequests }),
    collectGitContext(alternate, { baseCommit }),
  ]);
  expect(firstGit).toMatchObject({
    branch: "main",
    worktree: "checkout",
    baseCommit,
    pullRequests,
    changedPaths: ["src/view.ts"],
  });
  expect(secondGit).toMatchObject({
    branch: "alternate",
    worktree: "project-worktree",
    baseCommit,
    changedPaths: ["src/view.ts"],
  });
  expect(JSON.stringify(firstGit)).not.toContain(dataDir);
  expect(git(["status", "--porcelain"])).toBe("M src/view.ts");

  const workspace = await host.workspaces.create({ name: "Git shared space" });
  const outside = await host.workspaces.create({ name: "Outside project" });
  const first = await participant(workspace.id, "First Git participant");
  const second = await participant(workspace.id, "Second Git participant");
  const outsider = await participant(outside.id, "Outside agent");
  const firstSession = await first.sdk.sessions.start(workspace.id);
  const secondSession = await second.sdk.sessions.start(workspace.id);
  const repo = await host.resources.registerRepository(workspace.id, { key: "shared-repo", name: "Shared repo" });
  const firstInput = { sessionId: firstSession.id, repositoryId: repo.id, revision: 0, git: firstGit };
  const firstReport = await first.sdk.resources.reportGitContext(workspace.id, firstInput);
  const secondReport = await second.sdk.resources.reportGitContext(workspace.id, {
    sessionId: secondSession.id,
    repositoryId: repo.id,
    revision: 0,
    git: secondGit,
  });
  await expect(first.sdk.resources.reportGitContext(workspace.id, firstInput)).rejects.toMatchObject({ status: 409 });
  await expect(second.sdk.resources.reportGitContext(workspace.id, firstInput)).rejects.toMatchObject({ status: 403 });
  expect((await host.resources.gitContexts(workspace.id, { repositoryId: repo.id })).items).toEqual(
    expect.arrayContaining([firstReport, secondReport]),
  );
  const reservation = await second.sdk.resources.reserve(workspace.id, {
    mode: "advisory",
    sessionId: secondSession.id,
    resources: [{ kind: "directory", key: "src", repositoryId: repo.id }],
  });
  expect((await first.sdk.resources.gitConflicts(workspace.id, firstReport.id)).items).toEqual([
    { kind: "worktree", id: secondReport.id, actorId: second.id, paths: ["src/view.ts"] },
    { kind: "reservation", id: reservation.id, actorId: second.id, mode: "advisory", paths: ["src/view.ts"] },
  ]);
  await expect(outsider.sdk.resources.gitConflicts(workspace.id, firstReport.id)).rejects.toMatchObject({
    status: 404,
  });
  await second.sdk.sessions.end(workspace.id, secondSession.id, secondSession.revision);
  expect((await first.sdk.resources.gitConflicts(workspace.id, firstReport.id)).items).toEqual([]);
});
