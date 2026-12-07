import type { AgentTraceClient } from "@agent-trace/client";
import type { TaskLease } from "@agent-trace/contracts";
import { LeaseMaintenance } from "./lease-maintenance.js";
import type { LeaseMaintenanceOptions } from "./lease-maintenance.js";

export interface TrackedTaskLease {
  workspaceId: string;
  cardId: string;
  lease: TaskLease;
}

export type TaskLeaseMaintenanceOptions = LeaseMaintenanceOptions<TrackedTaskLease>;

export class TaskLeaseMaintenance extends LeaseMaintenance<TrackedTaskLease> {
  constructor(client: Pick<AgentTraceClient, "renewTaskLeases">, options: TaskLeaseMaintenanceOptions = {}) {
    super(
      ({ workspaceId, cardId }) => `${workspaceId}/${cardId}`,
      (workspaceId, leases, signal) =>
        client.renewTaskLeases(
          workspaceId,
          { items: leases.map(({ cardId, lease }) => ({ cardId, leaseId: lease.id, sessionId: lease.sessionId })) },
          signal,
        ),
      options,
    );
  }
}
