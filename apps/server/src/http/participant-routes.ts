import { z } from "zod";
import {
  apiErrorSchema,
  createParticipantSchema,
  editParticipantSchema,
  participantCredentialSchema,
  participantPageSchema,
  participantQuerySchema,
  participantSchema,
  participantStatusSchema,
  resourceIdSchema,
  versionInputSchema,
} from "@agent-trace/contracts";
import type { Participants } from "../modules/participants.js";
import { requireHost } from "../modules/permissions.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const params = z.object({ actorId: resourceIdSchema });
const path = "/api/v1/participants";
const item = `${path}/:actorId`;
const response = { 200: participantSchema, default: apiErrorSchema };

export function registerParticipantRoutes(app: LocalApp, service: Participants, { auth }: LocalAccess) {
  function manager(request: Parameters<typeof auth>[0]) {
    const actor = auth(request);
    requireHost(actor);
    return actor;
  }

  app.get(
    path,
    {
      schema: {
        querystring: participantQuerySchema,
        response: { 200: participantPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => {
      manager(req);
      return service.list(req.query.type, req.query);
    },
  );
  app.get(item, { schema: { params, response } }, async (req) => {
    manager(req);
    return service.get(req.params.actorId);
  });
  app.post(
    path,
    { schema: { body: createParticipantSchema, response: { 201: participantSchema, default: apiErrorSchema } } },
    async (req, reply) => {
      return reply.code(201).send(service.create(manager(req), req.body));
    },
  );
  app.patch(item, { schema: { params, body: editParticipantSchema, response } }, async (req) =>
    service.edit(manager(req), req.params.actorId, req.body),
  );
  app.post(`${item}/status`, { schema: { params, body: participantStatusSchema, response } }, async (req) =>
    service.setActive(manager(req), req.params.actorId, req.body.revision, req.body.active),
  );
  app.post(
    `${item}/credential`,
    {
      schema: {
        params,
        body: versionInputSchema,
        response: { 200: participantCredentialSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return service.issue(manager(req), req.params.actorId, req.body.revision);
    },
  );
  app.post(`${item}/credential/revoke`, { schema: { params, body: versionInputSchema, response } }, async (req) =>
    service.revoke(manager(req), req.params.actorId, req.body.revision),
  );
}
