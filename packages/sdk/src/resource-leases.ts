import type { AgentTraceClient } from "@agent-trace/client";
import type { ResourceLease } from "@agent-trace/contracts";
import { LeaseMaintenance } from "./lease-maintenance.js";
import type { LeaseMaintenanceOptions } from "./lease-maintenance.js";

export interface TrackedResourceLease {
  workspaceId: string;
  lease: ResourceLease;
}

export type ResourceLeaseMaintenanceOptions = LeaseMaintenanceOptions<TrackedResourceLease>;

export class ResourceLeaseMaintenance extends LeaseMaintenance<TrackedResourceLease> {
  constructor(client: Pick<AgentTraceClient, "renewReservations">, options: ResourceLeaseMaintenanceOptions = {}) {
    super(
      ({ workspaceId, lease }) => `${workspaceId}/${lease.id}`,
      (workspaceId, resources, signal) =>
        client.renewReservations(
          workspaceId,
          resources.map(({ lease }) => lease.id),
          signal,
        ),
      options,
    );
  }
}
