import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  actorPageSchema,
  actorSchema,
  agentRegistrationSchema,
  apiErrorSchema,
  capabilitiesSchema,
  directoryBindingSchema,
  healthSchema,
  resolvedWorkspaceSchema,
  sessionSchema,
  workspaceSchema,
} from "@agent-trace/contracts";
import type { InjectOptions } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";

const apiHost = "127.0.0.1:4310";
const devOrigin = "http://127.0.0.1:5174";

let app: Awaited<ReturnType<typeof createApp>>;
let dataDir: string;

function send(options: InjectOptions) {
  return app.inject({ ...options, headers: { host: apiHost, ...options.headers } });
}

async function registerAgent() {
  const response = await send({
    method: "POST",
    url: "/api/v1/actors",
    payload: { name: "Builder" },
    headers: { authorization: `Bearer ${readHostToken(dataDir)}` },
  });
  expect(response.statusCode).toBe(201);
  return agentRegistrationSchema.parse(response.json());
}

describe("local HTTP API", () => {
  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "agent-trace-http-"));
    app = await createApp({ dataDir, port: 4310, devWebPort: 5174 });
  });

  afterEach(async () => {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("serves the health contract", async () => {
    const response = await send({ url: "/api/v1/health" });
    expect(response.statusCode).toBe(200);
    expect(healthSchema.parse(response.json())).toEqual({ status: "ok" });
  });

  it("publishes OpenAPI from the route schemas", async () => {
    const response = await send({ url: "/api/v1/openapi.json" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      openapi: "3.1.0",
      components: { securitySchemes: { Bearer: { scheme: "bearer" } } },
      paths: {
        "/api/v1/health": {
          get: {
            responses: {
              200: { content: { "application/json": { schema: { properties: { status: { enum: ["ok"] } } } } } },
            },
          },
        },
        "/api/v1/workspaces/{workspaceId}/sessions/{sessionId}/end": { post: expect.any(Object) },
      },
    });
  });

  it("returns the shared error envelope for unknown API routes", async () => {
    const response = await send({ url: "/api/v1/unknown" });
    expect(response.statusCode).toBe(404);
    expect(apiErrorSchema.parse(response.json()).error).toMatchObject({ code: "NOT_FOUND" });
  });

  it("enforces loopback hosts and browser origins", async () => {
    const request = { method: "POST", url: "/api/v1/actors", payload: { name: "Builder" } } as const;
    const host = await send({ ...request, headers: { host: "example.com:4310" } });
    expect(host.statusCode).toBe(403);
    expect(apiErrorSchema.parse(host.json()).error.code).toBe("HOST_NOT_ALLOWED");
    const origin = await send({ ...request, headers: { origin: "http://127.0.0.1:9999" } });
    expect(origin.statusCode).toBe(403);
    expect(apiErrorSchema.parse(origin.json()).error.code).toBe("ORIGIN_NOT_ALLOWED");
    const unsafe = await send({ url: "/api/v1/workspaces" });
    expect(unsafe.statusCode).toBe(401);
  });

  it("issues an HttpOnly browser credential distinct from the host token and protects cookie writes", async () => {
    const token = readHostToken(dataDir);
    const login = await send({
      method: "POST",
      url: "/api/v1/auth/host",
      payload: { token },
      headers: { origin: devOrigin },
    });
    expect(login.statusCode).toBe(200);
    expect(actorSchema.parse(login.json()).type).toBe("human");
    expect(login.headers["set-cookie"]).toContain("HttpOnly");
    expect(login.headers["set-cookie"]).not.toContain(token);
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    const workspace = { method: "POST", url: "/api/v1/workspaces", payload: { name: "Example" } } as const;
    expect((await send({ ...workspace, headers: { cookie } })).statusCode).toBe(403);
    expect((await send({ ...workspace, headers: { cookie, origin: devOrigin } })).statusCode).toBe(201);
  });

  it("recovers and rotates an agent credential while preserving actor identity", async () => {
    const registered = await registerAgent();
    const headers = { authorization: `Bearer ${registered.token}` };
    const me = await send({ url: "/api/v1/actors/me", headers });
    expect(actorSchema.parse(me.json())).toEqual(registered.actor);

    const edited = await send({
      method: "PATCH",
      url: "/api/v1/actors/me",
      headers,
      payload: { name: "Reader", avatar: "https://example.com/avatar.png", revision: registered.actor.revision },
    });
    expect(edited.statusCode).toBe(200);
    const updated = actorSchema.parse(edited.json());
    expect(updated).toMatchObject({
      id: registered.actor.id,
      name: "Reader",
      avatar: "https://example.com/avatar.png",
    });

    const rotation = await send({ method: "POST", url: "/api/v1/actors/me/credential", headers });
    const next = agentRegistrationSchema.parse(rotation.json());
    expect(next.token).not.toBe(registered.token);
    expect(next.actor).toEqual(updated);
    expect((await send({ url: "/api/v1/actors/me", headers })).statusCode).toBe(401);
    expect(
      (await send({ url: "/api/v1/actors/me", headers: { authorization: `Bearer ${next.token}` } })).statusCode,
    ).toBe(200);
  });

  it("publishes host-only capabilities and keeps agent permissions narrow", async () => {
    const hostToken = readHostToken(dataDir);
    const hostCaps = capabilitiesSchema.parse(
      (
        await send({
          url: "/api/v1/capabilities",
          headers: { authorization: `Bearer ${hostToken}` },
        })
      ).json(),
    );
    expect(hostCaps.actor.type).toBe("human");
    expect(hostCaps.permissions).toEqual({
      manage: true,
      purge: true,
      moderate: true,
      rotateCredential: false,
    });
    expect((await send({ url: "/api/v1/capabilities" })).statusCode).toBe(401);

    const registered = await registerAgent();
    const agentCaps = capabilitiesSchema.parse(
      (
        await send({
          url: "/api/v1/capabilities",
          headers: { authorization: `Bearer ${registered.token}` },
        })
      ).json(),
    );
    expect(agentCaps.actor).toEqual(registered.actor);
    expect(agentCaps.permissions).toEqual({
      manage: true,
      purge: false,
      moderate: false,
      rotateCredential: true,
    });
  });

  it("applies idempotency and derives session authorship from the credential", async () => {
    const registered = await registerAgent();
    const headers = { authorization: `Bearer ${registered.token}`, "idempotency-key": randomUUID() };
    const request = { method: "POST", url: "/api/v1/workspaces", headers } as const;
    const first = await send({ ...request, payload: { name: "Example", description: "Private details" } });
    expect(first.statusCode).toBe(201);
    const workspace = workspaceSchema.parse(first.json());

    const repeated = await send({ ...request, payload: { name: "Example", description: "Private details" } });
    expect(repeated.json()).toEqual(workspace);
    const changed = await send({ ...request, payload: { name: "Changed" } });
    expect(apiErrorSchema.parse(changed.json()).error.code).toBe("IDEMPOTENCY_CONFLICT");

    const list = await send({ url: "/api/v1/workspaces?limit=1", headers });
    expect(list.json()).toMatchObject({ items: [{ id: workspace.id }], nextCursor: null });
    expect(list.json().items[0]).not.toHaveProperty("description");

    const url = `/api/v1/workspaces/${workspace.id}/sessions`;
    const spoofed = await send({ method: "POST", url, headers, payload: { actorId: randomUUID() } });
    expect(spoofed.statusCode).toBe(400);
    const created = await send({ method: "POST", url, headers, payload: {} });
    expect(created.statusCode).toBe(201);
    expect(sessionSchema.parse(created.json())).toMatchObject({
      actorId: registered.actor.id,
      workspaceId: workspace.id,
    });
  });

  it("reads paginated actors without credentials and reopens scoped bindings over the API", async () => {
    const first = await registerAgent();
    const second = await registerAgent();
    const headers = { authorization: `Bearer ${first.token}` };
    const firstPage = actorPageSchema.parse((await send({ url: "/api/v1/actors?limit=1", headers })).json());
    expect(firstPage.items).toHaveLength(1);
    const rest = actorPageSchema.parse(
      (await send({ url: `/api/v1/actors?cursor=${firstPage.nextCursor}`, headers })).json(),
    );
    expect([...firstPage.items, ...rest.items].map((actor) => actor.id)).toEqual(
      expect.arrayContaining([first.actor.id, second.actor.id]),
    );
    const peer = await send({ url: `/api/v1/actors/${second.actor.id}`, headers });
    expect(peer.json()).toEqual(second.actor);

    const created = await send({ method: "POST", url: "/api/v1/workspaces", headers, payload: { name: "Durable" } });
    const workspace = workspaceSchema.parse(created.json());
    const bindingUrl = `/api/v1/workspaces/${workspace.id}/bindings`;
    const linked = await send({ method: "POST", url: bindingUrl, headers, payload: { path: dataDir } });
    const binding = directoryBindingSchema.parse(linked.json());

    await app.close();
    app = await createApp({ dataDir, port: 4310, devWebPort: 5174 });
    expect(actorSchema.parse((await send({ url: "/api/v1/actors/me", headers })).json())).toEqual(first.actor);
    expect(directoryBindingSchema.parse((await send({ url: `${bindingUrl}/${binding.id}`, headers })).json())).toEqual(
      binding,
    );
    const resolved = await send({
      method: "POST",
      url: "/api/v1/workspaces/resolve",
      headers,
      payload: { path: join(dataDir, "src") },
    });
    expect(resolvedWorkspaceSchema.parse(resolved.json())).toMatchObject({
      workspace: { id: workspace.id },
      binding,
      match: "ancestor",
    });
  });
});
