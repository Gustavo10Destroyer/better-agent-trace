import {
  apiErrorSchema,
  cardCommandSchema,
  cardActivityPageSchema,
  cardActivityQuerySchema,
  editKanbanItemSchema,
  cardDetailsSchema,
  cardSchema,
  catalogEditSchema,
  catalogEntrySchema,
  catalogInputSchema,
  catalogSchema,
  resourceIdSchema,
  revisionSchema,
} from "@agent-trace/contracts";
import { z } from "zod";
import type { BoardCatalog } from "../modules/board-catalog.js";
import type { Kanban } from "../modules/kanban.js";
import type { CardDetailService } from "../modules/card-details.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

export const boardRoot = "/api/v1/workspaces/:workspaceId/boards/:boardId";
export const cardRoot = `${boardRoot}/cards/:cardId`;
export const boardAddressSchema = z.object({ workspaceId: resourceIdSchema, boardId: resourceIdSchema });
export const cardAddressSchema = boardAddressSchema.extend({ cardId: resourceIdSchema });
export const idempotencyHeaders = z.object({ "idempotency-key": resourceIdSchema.optional() });

export function registerCardDetailRoutes(
  app: LocalApp,
  cards: CardDetailService,
  catalog: BoardCatalog,
  kanban: Kanban,
  { auth }: LocalAccess,
) {
  app.get(
    `${cardRoot}/details`,
    {
      schema: { params: cardAddressSchema, response: { 200: cardDetailsSchema, default: apiErrorSchema } },
    },
    async (req) => {
      auth(req);
      return cards.get(req.params);
    },
  );

  app.get(
    `${cardRoot}/activity`,
    {
      schema: {
        params: cardAddressSchema,
        querystring: cardActivityQuerySchema,
        response: { 200: cardActivityPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => {
      auth(req);
      return cards.activity(req.params, req.query.before, req.query.limit);
    },
  );
  app.post(
    `${cardRoot}/duplicate`,
    {
      schema: {
        params: cardAddressSchema,
        headers: idempotencyHeaders,
        body: editKanbanItemSchema,
        response: { 201: cardSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(
          kanban.duplicate(auth(req).id, req.params, req.body.revision, req.body.title, req.headers["idempotency-key"]),
        ),
  );

  app.patch(
    `${cardRoot}/details`,
    {
      schema: {
        params: cardAddressSchema,
        headers: idempotencyHeaders,
        body: cardCommandSchema,
        response: { 200: cardSchema, default: apiErrorSchema },
      },
    },
    async (req) =>
      cards.command(auth(req), req.params, req.body.revision, req.body.command, req.headers["idempotency-key"]),
  );

  const catalogRoot = `${boardRoot}/catalog`;
  const catalogItem = `${catalogRoot}/:definitionId`;
  const itemParams = boardAddressSchema.extend({ definitionId: resourceIdSchema });

  app.get(
    catalogRoot,
    {
      schema: { params: boardAddressSchema, response: { 200: catalogSchema, default: apiErrorSchema } },
    },
    async (req) => {
      auth(req);
      return catalog.list(req.params);
    },
  );

  app.get(
    catalogItem,
    {
      schema: { params: itemParams, response: { 200: catalogEntrySchema, default: apiErrorSchema } },
    },
    async (req) => {
      auth(req);
      return catalog.get(req.params, req.params.definitionId);
    },
  );

  app.post(
    catalogRoot,
    {
      schema: {
        params: boardAddressSchema,
        headers: idempotencyHeaders,
        body: catalogInputSchema,
        response: { 201: catalogEntrySchema, default: apiErrorSchema },
      },
    },
    async (req, reply) =>
      reply.code(201).send(catalog.create(auth(req).id, req.params, req.body, req.headers["idempotency-key"])),
  );

  app.patch(
    catalogItem,
    {
      schema: {
        params: itemParams,
        body: catalogEditSchema,
        response: { 200: catalogEntrySchema, default: apiErrorSchema },
      },
    },
    async (req) => catalog.update(auth(req).id, req.params, req.params.definitionId, req.body.revision, req.body),
  );

  app.post(
    `${catalogItem}/archive`,
    {
      schema: {
        params: itemParams,
        body: z.strictObject({ revision: revisionSchema, archived: z.boolean() }),
        response: { 200: catalogEntrySchema, default: apiErrorSchema },
      },
    },
    async (req) => catalog.update(auth(req).id, req.params, req.params.definitionId, req.body.revision, req.body),
  );
}
