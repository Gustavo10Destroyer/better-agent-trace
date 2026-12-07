import { ApiRequestError, type AgentTraceClient } from "@agent-trace/client";
import type { TaskLease } from "@agent-trace/contracts";

export interface TrackedTaskLease {
  workspaceId: string;
  cardId: string;
  lease: TaskLease;
}

interface Entry {
  task: TrackedTaskLease;
  renewAt: number;
  validUntil: number;
  failures: number;
}

export interface TaskLeaseMaintenanceOptions {
  onLost?: (task: TrackedTaskLease, error: unknown) => void;
}

const keyFor = ({ workspaceId, cardId }: TrackedTaskLease) => `${workspaceId}/${cardId}`;

export class TaskLeaseMaintenance {
  readonly #entries = new Map<string, Entry>();
  readonly #controller = new AbortController();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running = false;

  constructor(
    private readonly client: Pick<AgentTraceClient, "renewTaskLeases">,
    private readonly options: TaskLeaseMaintenanceOptions = {},
  ) {}

  track(task: TrackedTaskLease) {
    if (this.#controller.signal.aborted) throw new Error("Lease maintenance is closed.");
    const key = keyFor(task);
    if (this.#entries.get(key)?.task.lease.id === task.lease.id) return;
    const now = performance.now();
    const duration = Date.parse(task.lease.expiresAt) - Date.parse(task.lease.acquiredAt);
    this.#entries.set(key, { task, renewAt: now, validUntil: now + duration, failures: 0 });
    this.#schedule();
  }

  forget(task: TrackedTaskLease) {
    const key = keyFor(task);
    if (this.#entries.get(key)?.task.lease.id !== task.lease.id) return;
    this.#entries.delete(key);
    this.#schedule();
  }

  close() {
    this.#controller.abort();
    this.#entries.clear();
    clearTimeout(this.#timer);
  }

  #schedule() {
    clearTimeout(this.#timer);
    if (this.#running || this.#entries.size === 0 || this.#controller.signal.aborted) return;
    const next = Math.min(...Array.from(this.#entries.values(), (entry) => entry.renewAt));
    this.#timer = setTimeout(() => void this.#renewDue(), Math.max(0, next - performance.now()));
    this.#timer.unref?.();
  }

  async #renewDue() {
    this.#running = true;
    try {
      const now = performance.now();
      const groups = new Map<string, Entry[]>();
      for (const entry of this.#entries.values()) {
        if (entry.renewAt > now) continue;
        const workspaceId = entry.task.workspaceId;
        const group = groups.get(workspaceId) ?? [];
        group.push(entry);
        groups.set(workspaceId, group);
      }
      await Promise.all(
        Array.from(groups, async ([workspaceId, entries]) => {
          for (let index = 0; index < entries.length; index += 50) {
            await this.#renew(workspaceId, entries.slice(index, index + 50));
          }
        }),
      );
    } finally {
      this.#running = false;
      this.#schedule();
    }
  }

  async #renew(workspaceId: string, entries: Entry[]) {
    const current = entries.filter((entry) => this.#entries.get(keyFor(entry.task)) === entry);
    if (!current.length) return;
    const sentAt = performance.now();
    const timeout = Math.max(1, Math.min(5_000, ...current.map(({ validUntil }) => Math.ceil(validUntil - sentAt))));
    try {
      const response = await this.client.renewTaskLeases(
        workspaceId,
        {
          items: current.map(({ task }) => ({
            cardId: task.cardId,
            leaseId: task.lease.id,
            sessionId: task.lease.sessionId,
          })),
        },
        AbortSignal.any([this.#controller.signal, AbortSignal.timeout(timeout)]),
      );
      const serverTime = Date.parse(response.serverTime);
      for (const entry of current) {
        const renewed = response.items.find(({ id }) => id === entry.task.lease.id);
        if (!renewed) {
          this.#lost(entry, new Error("The renewal response omitted the lease."));
          continue;
        }
        const remaining = Date.parse(renewed.expiresAt) - serverTime;
        entry.validUntil = sentAt + remaining;
        entry.renewAt = sentAt + remaining / 2;
        entry.failures = 0;
        entry.task = { ...entry.task, lease: renewed };
      }
    } catch (error) {
      if (this.#controller.signal.aborted) return;
      const status = error instanceof ApiRequestError ? error.status : undefined;
      if (current.length > 1 && (status === 404 || status === 409)) {
        // The server rolls back rejected batches. Retry independently to keep unrelated leases alive.
        await Promise.all(current.map((entry) => this.#renew(workspaceId, [entry])));
        return;
      }
      const now = performance.now();
      for (const entry of current) {
        if (status === 401 || status === 403 || status === 404 || status === 409 || now >= entry.validUntil) {
          this.#lost(entry, error);
          continue;
        }
        const backoff = Math.min(250 * 2 ** Math.min(entry.failures++, 4), 4_000);
        entry.renewAt = Math.min(now + backoff, entry.validUntil);
      }
    }
  }

  #lost(entry: Entry, error: unknown) {
    const key = keyFor(entry.task);
    if (this.#entries.get(key) !== entry) return;
    this.#entries.delete(key);
    try {
      this.options.onLost?.(entry.task, error);
    } catch {
      // Keep renewal running even if a consumer's notification callback fails.
    }
  }
}
