import { z } from "zod";
import {
  apiErrorSchema,
  createTemplateSchema,
  duplicateCollectionSchema,
  kanbanItemSchema,
  resourceIdSchema,
  templatePageSchema,
  templateQuerySchema,
  templateSchema,
  useTemplateSchema,
  versionInputSchema,
} from "@agent-trace/contracts";
import type { Templates } from "../modules/templates.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspace = z.object({ workspaceId: resourceIdSchema });
const board = workspace.extend({ boardId: resourceIdSchema });
const list = board.extend({ listId: resourceIdSchema });
const item = workspace.extend({ templateId: resourceIdSchema });
const headers = z.object({ "idempotency-key": resourceIdSchema.optional() });

export function registerTemplateRoutes(app: LocalApp, service: Templates, { auth }: LocalAccess) {
  const root = "/api/v1/workspaces/:workspaceId";
  const collection = `${root}/templates`;
  const template = `${collection}/:templateId`;
  app.get(
    collection,
    {
      schema: {
        params: workspace,
        querystring: templateQuerySchema,
        response: { 200: templatePageSchema, default: apiErrorSchema },
      },
    },
    async (request) => {
      auth(request);
      return service.list(request.params.workspaceId, request.query);
    },
  );
  app.get(
    template,
    { schema: { params: item, response: { 200: templateSchema, default: apiErrorSchema } } },
    async (request) => {
      auth(request);
      return service.get(request.params.workspaceId, request.params.templateId);
    },
  );
  app.post(
    collection,
    {
      schema: {
        params: workspace,
        headers,
        body: createTemplateSchema,
        response: { 201: templateSchema, default: apiErrorSchema },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          service.save(auth(request).id, request.params.workspaceId, request.body, request.headers["idempotency-key"]),
        ),
  );
  app.post(
    `${template}/apply`,
    {
      schema: {
        params: item,
        headers,
        body: useTemplateSchema,
        response: { 201: kanbanItemSchema, default: apiErrorSchema },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          service.apply(
            auth(request).id,
            request.params.workspaceId,
            request.params.templateId,
            request.body,
            request.headers["idempotency-key"],
          ),
        ),
  );
  for (const action of ["archive", "restore"] as const) {
    app.post(
      `${template}/${action}`,
      {
        schema: { params: item, body: versionInputSchema, response: { 200: templateSchema, default: apiErrorSchema } },
      },
      async (request) =>
        service.archive(
          auth(request).id,
          request.params.workspaceId,
          request.params.templateId,
          request.body.revision,
          action === "archive",
        ),
    );
  }
  app.post(
    `${root}/boards/:boardId/duplicate`,
    {
      schema: {
        params: board,
        body: duplicateCollectionSchema,
        headers,
        response: { 201: kanbanItemSchema, default: apiErrorSchema },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          service.duplicate(
            auth(request).id,
            request.params,
            request.body.revision,
            request.body.title,
            undefined,
            request.headers["idempotency-key"],
          ),
        ),
  );
  app.post(
    `${root}/boards/:boardId/lists/:listId/duplicate`,
    {
      schema: {
        params: list,
        body: duplicateCollectionSchema,
        headers,
        response: { 201: kanbanItemSchema, default: apiErrorSchema },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          service.duplicate(
            auth(request).id,
            request.params,
            request.body.revision,
            request.body.title,
            request.params.listId,
            request.headers["idempotency-key"],
          ),
        ),
  );
}
