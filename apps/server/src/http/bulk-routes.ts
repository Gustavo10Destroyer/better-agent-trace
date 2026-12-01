import { z } from "zod";
import { apiErrorSchema, bulkCardsResultSchema, bulkCardsSchema, resourceIdSchema } from "@agent-trace/contracts";
import type { BulkCards } from "../modules/bulk-cards.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

export function registerBulkRoutes(app: LocalApp, bulk: BulkCards, { auth }: LocalAccess) {
  app.post(
    "/api/v1/workspaces/:workspaceId/boards/:boardId/cards/bulk",
    {
      schema: {
        params: z.object({ workspaceId: resourceIdSchema, boardId: resourceIdSchema }),
        body: bulkCardsSchema,
        headers: z.object({ "idempotency-key": resourceIdSchema.optional() }),
        response: { 200: bulkCardsResultSchema, default: apiErrorSchema },
      },
    },
    async (request) => bulk.apply(auth(request), request.params, request.body, request.headers["idempotency-key"]),
  );
}
