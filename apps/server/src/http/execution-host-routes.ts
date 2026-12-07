import {
  apiErrorSchema,
  createExecutionHostSchema,
  executionHostGrantPageSchema,
  executionHostGrantSchema,
  executionHostPageSchema,
  executionHostSchema,
  pageQuerySchema,
  resourceIdSchema,
} from "@agent-trace/contracts";
import { z } from "zod";
import type { ExecutionHosts } from "../modules/execution-hosts.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const path = "/api/v1/execution-hosts";
const hostParams = z.object({ hostId: resourceIdSchema });
const grantParams = hostParams.extend({ actorId: resourceIdSchema });

export function registerExecutionHostRoutes(app: LocalApp, hosts: ExecutionHosts, { auth }: LocalAccess) {
  app.get(
    path,
    {
      schema: { querystring: pageQuerySchema, response: { 200: executionHostPageSchema, default: apiErrorSchema } },
    },
    async (req) => hosts.list(auth(req), req.query),
  );
  app.post(
    path,
    {
      schema: {
        body: createExecutionHostSchema,
        headers: z.object({ "idempotency-key": resourceIdSchema.optional() }),
        response: { 201: executionHostSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => reply.code(201).send(hosts.create(auth(req), req.body, req.headers["idempotency-key"])),
  );
  app.get(
    `${path}/:hostId/grants`,
    {
      schema: {
        params: hostParams,
        querystring: pageQuerySchema,
        response: { 200: executionHostGrantPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => hosts.grants(auth(req), req.params.hostId, req.query),
  );
  app.post(
    `${path}/:hostId/grants/:actorId`,
    {
      schema: {
        params: grantParams,
        body: z.strictObject({ active: z.boolean() }),
        response: { 200: executionHostGrantSchema, default: apiErrorSchema },
      },
    },
    async (req) => hosts.setGrant(auth(req), req.params.hostId, req.params.actorId, req.body.active),
  );
}
