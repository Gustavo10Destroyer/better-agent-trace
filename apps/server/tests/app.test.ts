import { apiErrorSchema, healthSchema } from "@agent-trace/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

describe("local HTTP API", () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => app.close());

  it("serves the health contract", async () => {
    const response = await app.inject("/api/v1/health");
    expect(response.statusCode).toBe(200);
    expect(healthSchema.parse(response.json())).toEqual({ status: "ok" });
  });

  it("publishes OpenAPI from the route schema", async () => {
    const response = await app.inject("/api/v1/openapi.json");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      openapi: "3.1.0",
      paths: {
        "/api/v1/health": {
          get: {
            responses: {
              200: {
                content: {
                  "application/json": { schema: { properties: { status: { enum: ["ok"] } } } },
                },
              },
            },
          },
        },
      },
    });
  });

  it("returns the shared error envelope for unknown API routes", async () => {
    const response = await app.inject("/api/v1/unknown");
    expect(response.statusCode).toBe(404);
    expect(apiErrorSchema.parse(response.json()).error).toMatchObject({ code: "NOT_FOUND" });
  });
});
