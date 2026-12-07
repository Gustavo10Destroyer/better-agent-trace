import {
  apiErrorSchema,
  coordinationContextQuerySchema,
  coordinationContextSchema,
  coordinationOverviewSchema,
  coordinationParticipantPageSchema,
  coordinationParticipantQuerySchema,
  coordinationWorkspaceParamsSchema,
} from "@agent-trace/contracts";
import type { CoordinationOverview } from "../modules/coordination-overview.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const root = "/api/v1/workspaces/:workspaceId/coordination";
const params = coordinationWorkspaceParamsSchema;

export function registerCoordinationRoutes(app: LocalApp, overview: CoordinationOverview, { auth }: LocalAccess) {
  app.get(
    `${root}/context`,
    {
      schema: {
        params,
        querystring: coordinationContextQuerySchema,
        response: { 200: coordinationContextSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return overview.context(auth(req), req.params.workspaceId, req.query.sessionId);
    },
  );
  app.get(
    `${root}/overview`,
    {
      schema: { params, response: { 200: coordinationOverviewSchema, default: apiErrorSchema } },
    },
    async (req) => overview.get(auth(req), req.params.workspaceId),
  );
  app.get(
    `${root}/participants`,
    {
      schema: {
        params,
        querystring: coordinationParticipantQuerySchema,
        response: { 200: coordinationParticipantPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => overview.participants(auth(req), req.params.workspaceId, req.query),
  );
}
