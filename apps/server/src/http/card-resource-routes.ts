import {
  apiErrorSchema,
  attachmentSchema,
  cardAttachmentPageSchema,
  cardCommentPageSchema,
  cardCommentSchema,
  cardDependencyPageSchema,
  cardDependencySchema,
  cardFieldSchema,
  catalogPageSchema,
  cardProjectionQuerySchema,
  cardProjectionSchema,
  cardResourcesQuerySchema,
  catalogEntrySchema,
  checklistItemSchema,
  checklistItemsPageSchema,
  checklistItemsQuerySchema,
  checklistPageSchema,
  checklistSummarySchema,
  resourceIdSchema,
} from "@agent-trace/contracts";
import type { CardAddress, CardResourcesQuery } from "@agent-trace/contracts";
import type { z } from "zod";
import type { CardDetailService } from "../modules/card-details.js";
import type { CardResources } from "../modules/card-resources.js";
import { DomainError } from "../modules/errors.js";
import { boardAddressSchema, boardRoot, cardAddressSchema, cardRoot } from "./card-detail-routes.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

function response(schema: z.ZodType) {
  return { 200: schema, default: apiErrorSchema };
}
function found<T>(items: T[]) {
  if (!items[0])
    throw new DomainError(404, "CARD_RESOURCE_NOT_FOUND", "This resource was not found in the requested scope.");
  return items[0];
}

type PageRead = (address: CardAddress, query: CardResourcesQuery) => unknown;
type ItemRead = (address: CardAddress, id: string) => unknown;

export function registerCardResourceRoutes(
  app: LocalApp,
  cards: CardDetailService,
  resources: CardResources,
  { auth }: LocalAccess,
) {
  app.get(
    cardRoot,
    {
      schema: {
        params: cardAddressSchema,
        querystring: cardProjectionQuerySchema,
        response: response(cardProjectionSchema),
      },
    },
    async (req) => {
      auth(req);
      return cards.project(req.params, req.query);
    },
  );

  const params = cardAddressSchema.extend({ id: resourceIdSchema });
  function collection(
    resource: string,
    pageSchema: z.ZodType,
    itemSchema: z.ZodType,
    page: PageRead,
    item: ItemRead,
    suffix = "",
  ) {
    app.get(
      `${cardRoot}/${resource}`,
      { schema: { params: cardAddressSchema, querystring: cardResourcesQuerySchema, response: response(pageSchema) } },
      async (req) => {
        auth(req);
        return page(req.params, req.query);
      },
    );
    app.get(
      `${cardRoot}/${resource}/:id${suffix}`,
      { schema: { params, response: response(itemSchema) } },
      async (req) => {
        auth(req);
        return item(req.params, req.params.id);
      },
    );
  }

  collection(
    "checklists",
    checklistPageSchema,
    checklistSummarySchema,
    (address, query) => resources.checklists(address, query),
    (address, id) => found(resources.checklists(address, { id }).items),
  );
  collection(
    "comments",
    cardCommentPageSchema,
    cardCommentSchema,
    (address, query) => resources.comments(address, query),
    (address, id) => resources.comment(address, id),
  );
  collection(
    "dependencies",
    cardDependencyPageSchema,
    cardDependencySchema,
    (address, query) => resources.dependencies(address, query),
    (address, id) => found(resources.dependencies(address, { id }).items),
  );
  collection(
    "attachments",
    cardAttachmentPageSchema,
    attachmentSchema,
    (address, query) => resources.attachments(address, query),
    (address, id) => resources.attachment(address, id),
    "/metadata",
  );
  collection(
    "labels",
    catalogPageSchema,
    catalogEntrySchema,
    (address, query) => resources.definitions(address, "label", query),
    (address, id) => found(resources.definitions(address, "label", { id }).items),
  );
  collection(
    "fields",
    catalogPageSchema,
    cardFieldSchema,
    (address, query) => resources.definitions(address, "field", query),
    (address, id) => resources.field(address, id),
  );

  const checklist = cardAddressSchema.extend({ checklistId: resourceIdSchema });
  const checklistItems = `${cardRoot}/checklists/:checklistId/items`;
  app.get(
    checklistItems,
    {
      schema: {
        params: checklist,
        querystring: checklistItemsQuerySchema,
        response: response(checklistItemsPageSchema),
      },
    },
    async (req) => {
      auth(req);
      return resources.checklistItems(req.params, req.params.checklistId, req.query);
    },
  );
  app.get(
    `${checklistItems}/:id`,
    { schema: { params: checklist.extend({ id: resourceIdSchema }), response: response(checklistItemSchema) } },
    async (req) => {
      auth(req);
      return found(resources.checklistItems(req.params, req.params.checklistId, { id: req.params.id }).items);
    },
  );

  for (const [name, kind] of [
    ["labels", "label"],
    ["fields", "field"],
  ] as const) {
    const base = `${boardRoot}/${name}`;
    app.get(
      base,
      {
        schema: {
          params: boardAddressSchema,
          querystring: cardResourcesQuerySchema,
          response: response(catalogPageSchema),
        },
      },
      async (req) => {
        auth(req);
        return resources.definitions(req.params, kind, req.query);
      },
    );
    app.get(
      `${base}/:id`,
      {
        schema: { params: boardAddressSchema.extend({ id: resourceIdSchema }), response: response(catalogEntrySchema) },
      },
      async (req) => {
        auth(req);
        return found(resources.definitions(req.params, kind, { id: req.params.id }).items);
      },
    );
  }
}
