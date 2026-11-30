import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eventEnvelopeSchema } from "../src/index.js";

describe("event envelope", () => {
  const event = {
    eventId: randomUUID(),
    workspaceId: randomUUID(),
    sequence: 42,
    type: "card.moved",
    version: 1,
    actorId: randomUUID(),
    sessionId: null,
    entityId: randomUUID(),
    occurredAt: "2026-11-30T22:00:00.000Z",
    payload: { listId: randomUUID(), position: 2 },
  };

  it("preserves the identity, workspace sequence, and JSON payload", () => {
    expect(eventEnvelopeSchema.parse(event)).toEqual(event);
  });

  it("rejects external IDs, nonpositive sequences, and timestamps outside UTC", () => {
    expect(eventEnvelopeSchema.safeParse({ ...event, actorId: "chat-123" }).success).toBe(false);
    expect(eventEnvelopeSchema.safeParse({ ...event, sequence: 0 }).success).toBe(false);
    expect(eventEnvelopeSchema.safeParse({ ...event, occurredAt: "2026-11-30T19:00:00-03:00" }).success).toBe(false);
  });
});
