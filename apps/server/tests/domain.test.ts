import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../src/infra/database.js";
import { agentCredentials, events, sessions } from "../src/infra/schema.js";
import { Actors } from "../src/modules/actors.js";
import { Sessions } from "../src/modules/sessions.js";
import { Workspaces } from "../src/modules/workspaces.js";

let directory: string;
let database: ReturnType<typeof openDatabase>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "agent-trace-domain-"));
  database = openDatabase(join(directory, "data"));
});

afterEach(() => {
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("SQLite foundations", () => {
  it("recovers identity, workspaces, bindings, and sessions after reopening SQLite", () => {
    const actors = new Actors(database.db, database.hostToken);
    const workspaces = new Workspaces(database.db);
    const agent = actors.register({ name: "Builder" });
    const second = actors.register({ name: "Builder" });
    expect(second.actor.id).not.toBe(agent.actor.id);

    const host = actors.authenticate(database.hostToken);
    const hostId = host.id;
    const workspace = workspaces.create(hostId, { name: "Local project" });
    const binding = workspaces.addBinding(host, workspace.id, directory);
    const session = new Sessions(database.db).start(agent.actor, workspace.id);

    database.close();
    database = openDatabase(join(directory, "data"));
    expect(new Actors(database.db, database.hostToken).authenticate(database.hostToken).id).toBe(hostId);
    expect(new Actors(database.db, database.hostToken).authenticate(agent.token)).toEqual(agent.actor);
    expect(new Workspaces(database.db).resolve(join(directory, "src"), host)).toMatchObject({
      binding,
      match: "ancestor",
    });
    expect(new Sessions(database.db).get(workspace.id, session.id)).toEqual(session);
    expect(
      database.db
        .select()
        .from(agentCredentials)
        .all()
        .map((row) => row.tokenHash),
    ).not.toContain(agent.token);
  });

  it("resolves the nearest active binding and avoids prefix matches and implicit workspace creation", () => {
    const actors = new Actors(database.db, database.hostToken);
    const workspaces = new Workspaces(database.db);
    const host = actors.authenticate(database.hostToken);
    const first = workspaces.create(host.id, { name: "Parent" });
    const second = workspaces.create(host.id, { name: "Child" });
    const project = join(directory, "project");
    const nested = join(project, "nested");
    mkdirSync(nested, { recursive: true });
    const shortcut = join(directory, "shortcut");
    symlinkSync(nested, shortcut, process.platform === "win32" ? "junction" : "dir");

    workspaces.addBinding(host, first.id, project);
    const binding = workspaces.addBinding(host, second.id, nested);
    expect(workspaces.resolve(shortcut, host)).toMatchObject({ workspace: { id: second.id }, match: "exact" });
    expect(workspaces.resolve(join(shortcut, "new-folder"), host)).toMatchObject({ binding, match: "ancestor" });
    if (process.platform !== "win32") {
      expect(workspaces.resolve(`${shortcut}/../new-folder`, host)).toMatchObject({
        workspace: { id: first.id },
        match: "ancestor",
      });
    }
    expect(() => workspaces.resolve(join(directory, "project2"), host)).toThrow(
      expect.objectContaining({ code: "WORKSPACE_NOT_BOUND" }),
    );
    expect(() => workspaces.resolve("relative", host)).toThrow(expect.objectContaining({ code: "INVALID_DIRECTORY" }));
    expect(workspaces.list({}).items).toHaveLength(2);

    workspaces.setArchived(host.id, second.id, second.revision, true);
    expect(workspaces.resolve(shortcut, host)).toMatchObject({ workspace: { id: first.id }, match: "ancestor" });
  });

  it("checks scope, preserves audit order, and ends active sessions when a workspace is archived", () => {
    const actors = new Actors(database.db, database.hostToken);
    const workspaces = new Workspaces(database.db);
    const sessionService = new Sessions(database.db);
    const host = actors.authenticate(database.hostToken);
    const agent = actors.register({ name: "Builder" }).actor;
    const key = randomUUID();
    const first = workspaces.create(host.id, { name: "Alpha" }, key);
    expect(workspaces.create(host.id, { name: "Alpha" }, key)).toEqual(first);
    expect(() => workspaces.create(host.id, { name: "Different" }, key)).toThrow(
      expect.objectContaining({ code: "IDEMPOTENCY_CONFLICT" }),
    );
    const second = workspaces.create(host.id, { name: "Beta" });
    const session = sessionService.start(agent, first.id);
    const binding = workspaces.addBinding(host, first.id, directory);

    expect(() => sessionService.get(second.id, session.id)).toThrow(
      expect.objectContaining({ code: "SESSION_NOT_FOUND" }),
    );
    expect(() => workspaces.setBindingArchived(host, second.id, binding.id, binding.revision, true)).toThrow(
      expect.objectContaining({ code: "BINDING_NOT_FOUND" }),
    );
    expect(() => sessionService.end(host, first.id, session.id, session.revision)).toThrow(
      expect.objectContaining({ code: "SESSION_OWNER_REQUIRED" }),
    );
    expect(() => workspaces.edit(host.id, first.id, { name: "Old", description: "", revision: 999 })).toThrow(
      expect.objectContaining({ code: "REVISION_CONFLICT" }),
    );

    workspaces.setArchived(host.id, first.id, first.revision, true);
    expect(sessionService.get(first.id, session.id).state).toBe("ended");
    expect(() => sessionService.start(agent, first.id)).toThrow(
      expect.objectContaining({ code: "WORKSPACE_ARCHIVED" }),
    );
    expect(
      database.db
        .select()
        .from(events)
        .where(eq(events.workspaceId, first.id))
        .orderBy(events.sequence)
        .all()
        .map((event) => [event.sequence, event.type]),
    ).toEqual([
      [1, "workspace.created"],
      [2, "session.started"],
      [3, "binding.created"],
      [4, "session.ended"],
      [5, "workspace.archived"],
    ]);
    expect(() =>
      database.db.update(sessions).set({ workspaceId: randomUUID() }).where(eq(sessions.id, session.id)).run(),
    ).toThrow(/FOREIGN KEY/);
  });
});
