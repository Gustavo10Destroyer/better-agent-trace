import { apiErrorSchema, searchPageSchema, searchQuerySchema } from "@agent-trace/contracts";
import type { Search } from "../modules/search.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

export function registerSearchRoutes(app: LocalApp, search: Search, { auth }: LocalAccess) {
  app.get(
    "/api/v1/search",
    { schema: { querystring: searchQuerySchema, response: { 200: searchPageSchema, default: apiErrorSchema } } },
    async (request) => {
      auth(request);
      return search.run(request.query);
    },
  );
}
