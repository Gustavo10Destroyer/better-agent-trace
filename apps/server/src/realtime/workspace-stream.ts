import { resourceIdSchema, workspaceSubscriptionSchema } from "@agent-trace/contracts";
import type { WorkspaceStreamMessage } from "@agent-trace/contracts";
import { z } from "zod";
import type { LocalAccess, LocalApp } from "../http/local-access.js";
import type { AgentTraceDb } from "../infra/database.js";
import { DomainError } from "../modules/errors.js";
import { eventsAfter, latestSequence } from "../modules/events.js";
import { getWorkspace } from "../modules/workspaces.js";

const batchSize = 128;

export function registerWorkspaceStream(app: LocalApp, db: AgentTraceDb, access: LocalAccess) {
  app.get(
    "/api/v1/workspaces/:workspaceId/events",
    {
      websocket: true,
      schema: { hide: true, params: z.object({ workspaceId: resourceIdSchema }) },
    },
    (socket, request) => {
      const { workspaceId } = request.params;
      const authenticationTimeout = setTimeout(() => socket.close(4401, "Subscription required"), 5_000);
      let polling: ReturnType<typeof setInterval> | undefined;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let pong = true;

      socket.on("error", () => socket.terminate());
      socket.on("pong", () => {
        pong = true;
      });
      socket.on("close", () => {
        clearTimeout(authenticationTimeout);
        clearInterval(polling);
        clearInterval(heartbeat);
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
          const { token, after } = subscription.data;
          access.authSocket(request, token);
          getWorkspace(db, workspaceId);
          let sequence = after;
          let ready = false;

          if (sequence > latestSequence(db, workspaceId)) {
            reset();
            return;
          }

          function publish() {
            if (socket.readyState !== socket.OPEN || socket.bufferedAmount > 256 * 1024) return;
            try {
              const events = eventsAfter(db, workspaceId, sequence, batchSize);
              if (events.some((event, index) => event.sequence !== sequence + index + 1)) {
                reset();
                return;
              }
              const last = events.at(-1);
              if (last) {
                send({ type: "events", events });
                sequence = last.sequence;
              }
              if (!ready && events.length < batchSize) {
                ready = true;
                send({ type: "ready", sequence });
              }
            } catch {
              socket.close(1011, "Event stream unavailable");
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
              access.authSocket(request, token);
              pong = false;
              socket.ping();
            } catch {
              socket.close(4401, "Invalid credential");
            }
          }, 15_000);
          publish();
        } catch (error) {
          if (error instanceof DomainError) {
            socket.close(4400 + (error.status - 400), "Subscription rejected");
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
