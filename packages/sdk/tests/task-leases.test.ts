import { randomUUID } from "node:crypto";
import { ApiRequestError } from "@agent-trace/client";
import { expect, it, vi } from "vitest";
import { TaskLeaseMaintenance } from "../src/task-leases.js";

it("renews leases in a batch and isolates a lost lease without stopping the other renewals", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const workspaceId = randomUUID();
  const activeCard = randomUUID();
  const revokedCard = randomUUID();
  const lease = {
    id: randomUUID(),
    actorId: randomUUID(),
    sessionId: randomUUID(),
    acquiredAt: "2026-12-08T12:00:00.000Z",
    expiresAt: "2026-12-08T12:00:05.000Z",
  };
  const revoked = { ...lease, id: randomUUID() };
  const onLost = vi.fn();
  const renew = vi.fn(async (_workspaceId: string, { items }: { items: { cardId: string }[] }) => {
    if (items.some(({ cardId }) => cardId === revokedCard)) throw new ApiRequestError(409);
    return { serverTime: lease.acquiredAt, items: [{ ...lease, cardId: activeCard }] };
  });
  const keeper = new TaskLeaseMaintenance({ renewTaskLeases: renew }, { onLost });
  try {
    keeper.track({ workspaceId, cardId: activeCard, lease });
    keeper.track({ workspaceId, cardId: revokedCard, lease: revoked });
    await vi.advanceTimersByTimeAsync(10);
    expect(renew.mock.calls.map(([, { items }]) => items.map(({ cardId }) => cardId))).toEqual([
      [activeCard, revokedCard],
      [activeCard],
      [revokedCard],
    ]);
    expect(onLost).toHaveBeenCalledExactlyOnceWith(
      { workspaceId, cardId: revokedCard, lease: revoked },
      expect.any(ApiRequestError),
    );
    await vi.advanceTimersByTimeAsync(2_500);
    expect(renew.mock.calls.at(-1)?.[1].items).toEqual([
      { cardId: activeCard, leaseId: lease.id, sessionId: lease.sessionId },
    ]);
  } finally {
    keeper.close();
    vi.useRealTimers();
  }
});
