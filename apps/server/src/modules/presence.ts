import type {
  Actor,
  EventActor,
  ParticipantPresence,
  PresenceConnection,
  WorkspacePresenceSnapshot,
} from "@agent-trace/contracts";
import type { AgentTraceDb } from "../infra/database.js";
import { DomainError } from "./errors.js";
import { requireExecutionHost } from "./execution-hosts.js";
import { assertSessionOwner } from "./sessions.js";

export interface PresencePeer {
  actor: EventActor;
  connectedAt: string;
  connection: PresenceConnection;
  isOpen: () => boolean;
  receive?: (snapshot: WorkspacePresenceSnapshot) => void;
}

export class WorkspacePresence {
  readonly #workspaces = new Map<string, Set<PresencePeer>>();

  add(workspaceId: string, peer: PresencePeer) {
    const peers = this.#workspaces.get(workspaceId) ?? new Set<PresencePeer>();
    peers.add(peer);
    this.#workspaces.set(workspaceId, peers);
    this.changed(workspaceId);
  }

  remove(workspaceId: string, peer: PresencePeer) {
    const peers = this.#workspaces.get(workspaceId);
    if (!peers?.delete(peer)) return;
    if (peers.size === 0) this.#workspaces.delete(workspaceId);
    else this.changed(workspaceId);
  }

  changed(workspaceId: string) {
    const peers = this.#workspaces.get(workspaceId);
    if (!peers) return;
    const snapshot = this.snapshot(workspaceId);
    for (const peer of peers) peer.receive?.(snapshot);
  }

  connectedAgentIds(workspaceId: string) {
    return new Set(
      [...(this.#workspaces.get(workspaceId) ?? [])]
        .filter(({ actor, isOpen }) => actor.type === "agent" && isOpen())
        .map(({ actor }) => actor.id),
    );
  }

  snapshot(workspaceId: string): WorkspacePresenceSnapshot {
    const participants = new Map<string, ParticipantPresence>();
    const contexts = new Map<string, Set<string>>();
    for (const { actor, connectedAt, connection, isOpen } of this.#workspaces.get(workspaceId) ?? []) {
      if (!isOpen()) continue;
      let participant = participants.get(actor.id);
      if (!participant) {
        participant = { actor, connectedAt, connections: [] };
        participants.set(actor.id, participant);
      }
      if (!connection.hostId && !connection.sessionId) continue;
      const existing = contexts.get(actor.id) ?? new Set<string>();
      const key = `${connection.hostId ?? ""}:${connection.sessionId ?? ""}`;
      if (existing.has(key)) continue;
      existing.add(key);
      contexts.set(actor.id, existing);
      participant.connections.push(connection);
    }
    return { version: 2, participants: [...participants.values()] };
  }
}

export function authenticatePresence(
  db: AgentTraceDb,
  actor: Actor,
  workspaceId: string,
  { hostId, sessionId }: Pick<PresenceConnection, "hostId" | "sessionId">,
): PresenceConnection {
  const session = assertSessionOwner(db, workspaceId, actor.id, sessionId, true);
  if (session && hostId && hostId !== session.hostId) {
    throw new DomainError(403, "SESSION_HOST_MISMATCH", "The session belongs to a different execution host.");
  }
  const resolvedHost = hostId ?? session?.hostId;
  const host = resolvedHost ? requireExecutionHost(db, actor, resolvedHost) : undefined;
  return { ...(host ? { hostId: host.id, hostName: host.name } : {}), ...(session ? { sessionId: session.id } : {}) };
}
