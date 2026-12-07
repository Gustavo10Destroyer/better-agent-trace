import type { Actor, CoordinationSyncQuery, EventEnvelope } from "@agent-trace/contracts";
import type { AgentTraceDb } from "../infra/database.js";
import { DomainError } from "./errors.js";
import { eventsAfter, latestPrivateSequence, latestSequence, privateEventsAfter } from "./events.js";
import { requireWorkspaceAccess } from "./workspace-access.js";
import { getWorkspace } from "./workspaces.js";

function syncPage(sequence: number, items: EventEnvelope[], limit: number) {
  return {
    sequence,
    items: items.slice(0, limit),
    nextAfter: items.length > limit ? items[limit - 1]!.sequence : null,
  };
}

export function coordinationSync(
  db: AgentTraceDb,
  actor: Actor,
  workspaceId: string,
  { after, privateAfter, limit = 50 }: CoordinationSyncQuery,
) {
  return db.transaction((tx) => {
    requireWorkspaceAccess(tx, actor, workspaceId);
    getWorkspace(tx, workspaceId);
    const shared = latestSequence(tx, workspaceId);
    const restricted = latestPrivateSequence(tx, workspaceId, actor.id);
    if ((after ?? 0) > shared || (privateAfter ?? 0) > restricted) {
      throw new DomainError(409, "SYNC_CURSOR_AHEAD", "Get fresh coordination cursors before resuming.");
    }
    return {
      public: syncPage(shared, after === undefined ? [] : eventsAfter(tx, workspaceId, after, limit + 1), limit),
      private: syncPage(
        restricted,
        privateAfter === undefined ? [] : privateEventsAfter(tx, workspaceId, actor.id, privateAfter, limit + 1),
        limit,
      ),
    };
  });
}
