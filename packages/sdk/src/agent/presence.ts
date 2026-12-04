import { setTimeout as delay } from "node:timers/promises";
import { ApiRequestError } from "@agent-trace/client";
import type { AgentTrace } from "../sdk.js";

export type AgentPresence = {
  join(workspaceId: string, sessionKey: string, connect: () => Promise<AgentTrace>): void;
  leave(workspaceId: string, sessionKey: string): void;
};

type Subscription = {
  sessions: Set<string>;
  controller: AbortController;
  stop?: () => void;
};

/** Shares one presence subscription per workspace for this plugin's credential. */
export class WorkspacePresence implements AgentPresence {
  readonly #subscriptions = new Map<string, Subscription>();

  join(workspaceId: string, sessionKey: string, connect: () => Promise<AgentTrace>) {
    const current = this.#subscriptions.get(workspaceId);
    if (current) {
      current.sessions.add(sessionKey);
      return;
    }
    const entry: Subscription = { sessions: new Set([sessionKey]), controller: new AbortController() };
    this.#subscriptions.set(workspaceId, entry);
    void this.#subscribe(workspaceId, entry, connect).catch(() => {
      if (this.#subscriptions.get(workspaceId) === entry) this.#subscriptions.delete(workspaceId);
    });
  }

  leave(workspaceId: string, sessionKey: string) {
    const entry = this.#subscriptions.get(workspaceId);
    if (!entry || !entry.sessions.delete(sessionKey) || entry.sessions.size) return;
    this.#subscriptions.delete(workspaceId);
    entry.controller.abort();
    entry.stop?.();
  }

  leaveSession(sessionKey: string) {
    for (const workspaceId of this.#subscriptions.keys()) this.leave(workspaceId, sessionKey);
  }

  async #subscribe(workspaceId: string, entry: Subscription, connect: () => Promise<AgentTrace>) {
    const { signal } = entry.controller;
    const { client, actor } = await connect();
    if (signal.aborted || actor?.type !== "agent") {
      if (this.#subscriptions.get(workspaceId) === entry) this.#subscriptions.delete(workspaceId);
      return;
    }
    const cursor = () => client.workspaceCursor(workspaceId, signal).then(({ sequence }) => sequence);
    let retryMs = 250;
    while (!signal.aborted) {
      let after: number;
      try {
        after = await cursor();
      } catch (error) {
        if (signal.aborted || (error instanceof ApiRequestError && [400, 401, 403, 404].includes(error.status))) {
          throw error;
        }
        await delay(retryMs, undefined, { signal });
        retryMs = Math.min(retryMs * 2, 5_000);
        continue;
      }
      if (signal.aborted) return;
      entry.stop = client.watchWorkspace(workspaceId, {
        after,
        onEvents: () => {},
        onReset: cursor,
      });
      return;
    }
  }
}
