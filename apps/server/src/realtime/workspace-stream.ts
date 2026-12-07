import {
  apiErrorSchema,
  coordinationSyncQuerySchema,
  coordinationSyncSchema,
  resourceIdSchema,
  workspacePresenceSchema,
  workspaceSubscriptionSchema,
} from "@agent-trace/contracts";
import type { EventEnvelope, WorkspacePresenceSnapshot, WorkspaceStreamMessage } from "@agent-trace/contracts";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { LocalAccess, LocalApp } from "../http/local-access.js";
import type { AgentTraceDb } from "../infra/database.js";
import { actors } from "../infra/schema.js";
import { coordinationSync } from "../modules/coordination-sync.js";
import { DomainError } from "../modules/errors.js";
import { eventsAfter, latestPrivateSequence, latestSequence, privateEventsAfter } from "../modules/events.js";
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
    "/api/v1/workspaces/:workspaceId/coordination/sync",
    {
      schema: {
        params,
        querystring: coordinationSyncQuerySchema,
        response: { 200: coordinationSyncSchema, default: apiErrorSchema },
      },
    },
    async (request) => coordinationSync(db, access.auth(request), request.params.workspaceId, request.query),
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

      function reset(sequence: number, restricted = false) {
        send({ type: restricted ? "private.reset" : "reset", sequence });
        socket.close(4409, "Snapshot required");
      }

      socket.once("message", (raw, binary) => {
        clearTimeout(authenticationTimeout);
        try {
          if (binary) throw new SyntaxError("Text subscription required");
          const subscription = workspaceSubscriptionSchema.safeParse(JSON.parse(raw.toString()));
          if (!subscription.success) throw new SyntaxError("Invalid subscription");
          const { token, after, privateAfter, presence, presenceVersion, hostId, sessionId } = subscription.data;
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
          const publicCursor = { sequence: after, ready: false };
          const privateCursor = privateAfter !== undefined ? { sequence: privateAfter, ready: false } : undefined;
          const publicLatest = () => latestSequence(db, workspaceId);
          const privateLatest = () => latestPrivateSequence(db, workspaceId, id);

          const sequence = publicLatest();
          if (after > sequence) {
            reset(sequence);
            return;
          }
          if (privateCursor) {
            const privateSequence = privateLatest();
            if (privateCursor.sequence > privateSequence) {
              reset(privateSequence, true);
              return;
            }
          }

          const connectedAt = new Date().toISOString();
          if (type === "agent") db.update(actors).set({ lastConnectedAt: connectedAt }).where(eq(actors.id, id)).run();
          peer = {
            actor: { id, type, name, avatar },
            connectedAt,
            connection,
            isOpen: () => socket.readyState === socket.OPEN,
          };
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

          function publishFeed(
            cursor: { sequence: number; ready: boolean },
            latest: () => number,
            load: (sequence: number) => EventEnvelope[],
            restricted = false,
          ) {
            const deadline = Date.now() + publishBudgetMs;
            for (let batch = 0; batch < maxBatchesPerPublish && Date.now() <= deadline; batch += 1) {
              const events = load(cursor.sequence);
              if (events.some((event, index) => event.sequence !== cursor.sequence + index + 1)) {
                reset(latest(), restricted);
                return;
              }
              const last = events.at(-1);
              if (last) {
                send({ type: restricted ? "private.events" : "events", events });
                cursor.sequence = last.sequence;
              }
              if (events.length < batchSize) {
                if (!cursor.ready) {
                  cursor.ready = true;
                  send({ type: restricted ? "private.ready" : "ready", sequence: cursor.sequence });
                }
                return;
              }
              if (socket.readyState !== socket.OPEN || socket.bufferedAmount > 256 * 1024) return;
            }
          }

          function publish() {
            if (socket.readyState !== socket.OPEN || socket.bufferedAmount > 256 * 1024) return;
            try {
              authenticate();
              flushPresence();
              if (privateCursor) {
                publishFeed(
                  privateCursor,
                  privateLatest,
                  (sequence) => privateEventsAfter(db, workspaceId, id, sequence, batchSize),
                  true,
                );
              }
              if (socket.readyState === socket.OPEN && socket.bufferedAmount <= 256 * 1024) {
                publishFeed(publicCursor, publicLatest, (sequence) =>
                  eventsAfter(db, workspaceId, sequence, batchSize),
                );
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
  return connected;
}
