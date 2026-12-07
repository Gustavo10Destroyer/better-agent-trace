import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { ResourceLeaseMaintenance } from "../src/resource-leases.js";

it("maintains tracked resource reservations using UUID batches and the server clock", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const workspaceId = randomUUID();
  const acquiredAt = "2026-12-08T12:00:00.000Z";
  const lease = { id: randomUUID(), acquiredAt, expiresAt: "2026-12-08T12:00:10.000Z" };
  const another = { ...lease, id: randomUUID() };
  const renew = vi.fn(async () => ({
    serverTime: "2026-12-08T12:00:02.000Z",
    items: [lease, another],
  }));
  const keeper = new ResourceLeaseMaintenance({ renewReservations: renew });
  try {
    keeper.track({ workspaceId, lease });
    keeper.track({ workspaceId, lease: another });
    await vi.advanceTimersByTimeAsync(10);
    expect(renew).toHaveBeenCalledExactlyOnceWith(workspaceId, [lease.id, another.id], expect.any(AbortSignal));
    keeper.forget({ workspaceId, lease });
    await vi.advanceTimersByTimeAsync(3990);
    expect(renew).toHaveBeenLastCalledWith(workspaceId, [another.id], expect.any(AbortSignal));
  } finally {
    keeper.close();
    vi.useRealTimers();
  }
});
