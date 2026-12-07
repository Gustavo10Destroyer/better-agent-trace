import {
  apiErrorSchema,
  gitContextConflictsSchema,
  gitContextQuerySchema,
  gitCoordinationContextPageSchema,
  gitCoordinationContextSchema,
  reportGitContextSchema,
  resourceIdSchema,
} from "@agent-trace/contracts";
import { z } from "zod";
import type { GitContexts } from "../modules/git-context.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspace = z.object({ workspaceId: resourceIdSchema });
const root = "/api/v1/workspaces/:workspaceId/git-contexts";

export function registerGitContextRoutes(app: LocalApp, context: GitContexts, { auth }: LocalAccess) {
  app.get(
    root,
    {
      schema: {
        params: workspace,
        querystring: gitContextQuerySchema,
        response: { 200: gitCoordinationContextPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => context.list(auth(req), req.params.workspaceId, req.query),
  );
  app.post(
    root,
    {
      schema: {
        params: workspace,
        body: reportGitContextSchema,
        response: { 200: gitCoordinationContextSchema, default: apiErrorSchema },
      },
    },
    async (req) => context.report(auth(req), req.params.workspaceId, req.body),
  );
  app.get(
    `${root}/:id/conflicts`,
    {
      schema: {
        params: workspace.extend({ id: resourceIdSchema }),
        response: { 200: gitContextConflictsSchema, default: apiErrorSchema },
      },
    },
    async (req) => context.conflicts(auth(req), req.params.workspaceId, req.params.id),
  );
}
