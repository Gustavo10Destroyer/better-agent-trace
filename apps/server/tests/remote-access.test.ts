import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { readHostToken } from "../src/infra/database.js";
import { publicApiOrigin } from "../src/infra/local-config.js";

it("accepts a configured HTTPS host only through a loopback proxy and protects browser credentials", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "trace-remote-access-"));
  const origin = publicApiOrigin("https://trace.example.test")!;
  const app = await createApp({ dataDir, port: 4310, publicOrigin: origin });
  const scope = { host: origin.host, "x-forwarded-proto": "https" };

  try {
    const health = "/api/v1/health";
    expect((await app.inject({ url: health, headers: { host: "127.0.0.1:4310" } })).statusCode).toBe(200);
    expect(
      (await app.inject({ url: health, headers: { ...scope, "x-forwarded-host": "other.example.test" } })).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: health, headers: { ...scope, host: "other.example.test" } })).json()).toMatchObject(
      { error: { code: "HOST_NOT_ALLOWED" } },
    );
    expect((await app.inject({ url: health, headers: { host: origin.host } })).json()).toMatchObject({
      error: { code: "HTTPS_PROXY_REQUIRED" },
    });
    expect((await app.inject({ url: health, headers: scope, remoteAddress: "192.0.2.10" })).json()).toMatchObject({
      error: { code: "HTTPS_PROXY_REQUIRED" },
    });
    expect(
      (await app.inject({ url: health, headers: { ...scope, origin: "http://localhost:4310" } })).json(),
    ).toMatchObject({
      error: { code: "ORIGIN_NOT_ALLOWED" },
    });
    expect(
      (
        await app.inject({
          url: health,
          headers: { host: "127.0.0.1:4310", origin: origin.origin, "x-forwarded-proto": "https" },
        })
      ).json(),
    ).toMatchObject({ error: { code: "ORIGIN_NOT_ALLOWED" } });

    const token = readHostToken(dataDir);
    const localLogin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/host",
      headers: { host: "127.0.0.1:4310" },
      payload: { token },
    });
    const localCookie = (localLogin.headers["set-cookie"] as string).split(";")[0];
    expect(
      (await app.inject({ url: "/api/v1/actors/me", headers: { ...scope, cookie: localCookie } })).statusCode,
    ).toBe(401);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/host",
      headers: { ...scope, origin: origin.origin },
      payload: { token },
    });
    expect(login.statusCode).toBe(200);
    expect(login.headers["set-cookie"]).toEqual(expect.stringContaining("; Secure;"));
    const cookie = (login.headers["set-cookie"] as string).split(";")[0];
    expect(cookie).not.toBe(localCookie);
    const workspace = { method: "POST" as const, url: "/api/v1/workspaces", payload: { name: "Remote" } };
    expect((await app.inject({ ...workspace, headers: { ...scope, cookie } })).json()).toMatchObject({
      error: { code: "ORIGIN_REQUIRED" },
    });
    expect((await app.inject({ ...workspace, headers: { ...scope, origin: origin.origin, cookie } })).statusCode).toBe(
      201,
    );
    const logout = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { ...scope, origin: origin.origin, cookie },
    });
    expect(logout.headers["set-cookie"]).toEqual(expect.stringContaining("; Secure;"));
    expect((await app.inject({ url: "/api/v1/actors/me", headers: { ...scope, cookie } })).statusCode).toBe(401);
  } finally {
    await app.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

it("validates the public origin before using it", () => {
  expect(publicApiOrigin("https://Trace.example.test:7443/")?.origin).toBe("https://trace.example.test:7443");
  for (const input of [
    "http://trace.example.test",
    "https://trace.example.test/path",
    "https://user@trace.example.test",
  ]) {
    expect(() => publicApiOrigin(input)).toThrow("AGENT_TRACE_PUBLIC_ORIGIN must be an HTTPS origin");
  }
});
