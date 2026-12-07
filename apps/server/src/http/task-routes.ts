import {
  apiErrorSchema,
  claimTaskSchema,
  createTaskSchema,
  pageQuerySchema,
  renewTaskLeasesResultSchema,
  renewTaskLeasesSchema,
  resourceIdSchema,
  taskCommandSchema,
  taskDetailSchema,
  taskLeaseHistoryPageSchema,
  taskPageQuerySchema,
  taskPageSchema,
  taskPublicationSchema,
} from "@agent-trace/contracts";
import { z } from "zod";
import type { Tasks } from "../modules/tasks.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspace = z.object({ workspaceId: resourceIdSchema });
const card = workspace.extend({ cardId: resourceIdSchema });
const root = "/api/v1/workspaces/:workspaceId/tasks";
const detail = `${root}/:cardId`;
const key = z.object({ "idempotency-key": resourceIdSchema.optional() });
const response = { 200: taskDetailSchema, default: apiErrorSchema };

export function registerTaskRoutes(app: LocalApp, tasks: Tasks, { auth }: LocalAccess) {
  app.get(
    "/api/v1/tasks",
    {
      schema: { querystring: taskPageQuerySchema, response: { 200: taskPageSchema, default: apiErrorSchema } },
    },
    async (req) => tasks.list(auth(req), req.query),
  );
  app.get(
    root,
    {
      schema: {
        params: workspace,
        querystring: taskPageQuerySchema,
        response: { 200: taskPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => tasks.list(auth(req), req.query, req.params.workspaceId),
  );
  app.post(
    root,
    {
      schema: {
        params: workspace,
        headers: key.extend({ "agent-trace-session": resourceIdSchema.optional() }),
        body: createTaskSchema,
        response: { 201: taskDetailSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(
          tasks.create(
            auth(req),
            req.params.workspaceId,
            req.body,
            req.headers["idempotency-key"],
            req.headers["agent-trace-session"],
          ),
        ),
  );
  app.get(detail, { schema: { params: card, response } }, async (req) => tasks.get(auth(req), req.params));
  app.post(
    `${detail}/publication`,
    {
      schema: { params: card, body: taskPublicationSchema, response },
    },
    async (req) => tasks.publish(auth(req), req.params, req.body),
  );
  app.post(
    `${detail}/claim`,
    {
      schema: { params: card, headers: key, body: claimTaskSchema, response },
    },
    async (req) => tasks.claim(auth(req), req.params, req.body, req.headers["idempotency-key"]),
  );
  app.post(
    `${root}/leases/renew`,
    {
      schema: {
        params: workspace,
        body: renewTaskLeasesSchema,
        response: { 200: renewTaskLeasesResultSchema, default: apiErrorSchema },
      },
    },
    async (req) => tasks.renew(auth(req), req.params.workspaceId, req.body),
  );
  app.post(
    `${detail}/command`,
    {
      schema: { params: card, body: taskCommandSchema, response },
    },
    async (req) => tasks.command(auth(req), req.params, req.body),
  );
  app.get(
    `${detail}/leases`,
    {
      schema: {
        params: card,
        querystring: pageQuerySchema,
        response: { 200: taskLeaseHistoryPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => tasks.history(auth(req), req.params, req.query),
  );
}
