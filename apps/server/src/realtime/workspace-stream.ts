import {
  apiErrorSchema,
  resourceIdSchema,
  workspacePresenceSchema,
  workspaceSubscriptionSchema,
} from "@agent-trace/contracts";
import type { WorkspacePresenceSnapshot, WorkspaceStreamMessage } from "@agent-trace/contracts";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { LocalAccess, LocalApp } from "../http/local-access.js";
import type { AgentTraceDb } from "../infra/database.js";
import { actors } from "../infra/schema.js";
import { DomainError } from "../modules/errors.js";
import { eventsAfter, latestSequence } from "../modules/events.js";
import { authenticatePresence, WorkspacePresence } from "../modules/presence.js";
import type { PresencePeer } from "../modules/presence.js";
import { getWorkspace } from "../modules/workspaces.js";
import { requireWorkspaceAccess } from "../modules/workspace-access.js";

const batchSize = 128;
const maxBatchesPerPublish = 16;
const publishBudgetMs = 25;

function accessCloseCode(error: DomainError) {
  return error.status === 409 ? 4403 : 4400 + (error.status - 400);
}

export function registerWorkspaceStream(app: LocalApp, db: AgentTraceDb, access: LocalAccess) {
  const connected = new WorkspacePresence();
  const params = z.object({ workspaceId: resourceIdSchema });
  app.get(
    "/api/v1/workspaces/:workspaceId/presence",
    { schema: { params, response: { 200: workspacePresenceSchema, default: apiErrorSchema } } },
    async (request) => {
      access.auth(request);
      getWorkspace(db, request.params.workspaceId);
      return connected.snapshot(request.params.workspaceId);
    },
  );

  app.get(
    "/api/v1/workspaces/:workspaceId/events",
    {
      websocket: true,
      schema: { hide: true, params },
    },
    (socket, request) => {
      const { workspaceId } = request.params;
      const authenticationTimeout = setTimeout(() => socket.close(4401, "Subscription required"), 5_000);
      let polling: ReturnType<typeof setInterval> | undefined;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let pong = true;
      let peer: PresencePeer | undefined;
      let pendingPresence: WorkspacePresenceSnapshot | undefined;

      socket.on("error", () => socket.terminate());
      socket.on("pong", () => {
        pong = true;
      });
      socket.on("close", () => {
        clearTimeout(authenticationTimeout);
        clearInterval(polling);
        clearInterval(heartbeat);
        if (peer) connected.remove(workspaceId, peer);
      });

      function send(message: WorkspaceStreamMessage) {
        socket.send(JSON.stringify(message));
      }

      function reset() {
        send({ type: "reset", sequence: latestSequence(db, workspaceId) });
        socket.close(4409, "Snapshot required");
      }

      socket.once("message", (raw, binary) => {
        clearTimeout(authenticationTimeout);
        try {
          if (binary) throw new SyntaxError("Text subscription required");
          const subscription = workspaceSubscriptionSchema.safeParse(JSON.parse(raw.toString()));
          if (!subscription.success) throw new SyntaxError("Invalid subscription");
          const { token, after, presence, presenceVersion, hostId, sessionId } = subscription.data;
          function authenticate() {
            const current = access.authSocket(request, token);
            requireWorkspaceAccess(db, current, workspaceId);
            const connection = authenticatePresence(db, current, workspaceId, { hostId, sessionId });
            return { current, connection };
          }
          const {
            current: { id, type, name, avatar },
            connection,
          } = authenticate();
          getWorkspace(db, workspaceId);
          let sequence = after;
          let ready = false;

          if (sequence > latestSequence(db, workspaceId)) {
            reset();
            return;
          }

          const connectedAt = new Date().toISOString();
          if (type === "agent") db.update(actors).set({ lastConnectedAt: connectedAt }).where(eq(actors.id, id)).run();
          peer = { actor: { id, type, name, avatar }, connectedAt, connection };
          if (presence || presenceVersion)
            peer.receive = (snapshot) => {
              pendingPresence = snapshot;
            };
          connected.add(workspaceId, peer);

          function flushPresence() {
            if (!pendingPresence) return;
            if (presence) {
              send({
                type: "presence",
                agents: pendingPresence.participants.map(({ actor }) => actor).filter(({ type }) => type === "agent"),
              });
            }
            if (presenceVersion) send({ type: "participants.presence", ...pendingPresence });
            pendingPresence = undefined;
          }

          function publish() {
            if (socket.readyState !== socket.OPEN || socket.bufferedAmount > 256 * 1024) return;
            try {
              authenticate();
              flushPresence();
              const deadline = Date.now() + publishBudgetMs;
              let caughtUp = false;
              let batches = 0;
              while (batches < maxBatchesPerPublish && Date.now() <= deadline) {
                const events = eventsAfter(db, workspaceId, sequence, batchSize);
                if (events.some((event, index) => event.sequence !== sequence + index + 1)) {
                  reset();
                  return;
                }
                const last = events.at(-1);
                if (!last) {
                  caughtUp = true;
                  break;
                }
                send({ type: "events", events });
                sequence = last.sequence;
                batches += 1;
                if (events.length < batchSize) {
                  caughtUp = true;
                  break;
                }
                if (socket.readyState !== socket.OPEN || socket.bufferedAmount > 256 * 1024) break;
              }
              if (!ready && caughtUp) {
                ready = true;
                send({ type: "ready", sequence });
              }
            } catch (error) {
              if (error instanceof DomainError) socket.close(accessCloseCode(error), "Access unavailable");
              else socket.close(1011, "Event stream unavailable");
            }
          }

          polling = setInterval(publish, 120);
          heartbeat = setInterval(() => {
            if (!pong) {
              socket.terminate();
              return;
            }
            if (socket.readyState !== socket.OPEN) return;
            try {
              const { current } = authenticate();
              if (peer && (current.name !== peer.actor.name || current.avatar !== peer.actor.avatar)) {
                peer.actor = { id: current.id, type: current.type, name: current.name, avatar: current.avatar };
                connected.changed(workspaceId);
              }
              pong = false;
              socket.ping();
            } catch {
              socket.close(4401, "Invalid credential");
            }
          }, 15_000);
          publish();
        } catch (error) {
          if (error instanceof DomainError) {
            socket.close(accessCloseCode(error), "Subscription rejected");
          } else if (error instanceof SyntaxError) {
            socket.close(4400, "Invalid subscription");
          } else {
            socket.close(1011, "Event stream unavailable");
          }
        }
      });
    },
  );
}
