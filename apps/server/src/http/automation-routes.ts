import { z } from "zod";
import {
  apiErrorSchema,
  automationPageSchema,
  automationQuerySchema,
  automationRunPageSchema,
  automationRunQuerySchema,
  automationSchema,
  editAutomationSchema,
  newAutomationSchema,
  resourceIdSchema,
  versionInputSchema,
} from "@agent-trace/contracts";
import type { AutomationRules } from "../modules/automation-rules.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const board = z.object({ workspaceId: resourceIdSchema, boardId: resourceIdSchema });
const rule = board.extend({ ruleId: resourceIdSchema });

export function registerAutomationRoutes(app: LocalApp, rules: AutomationRules, { auth }: LocalAccess) {
  const base = "/api/v1/workspaces/:workspaceId/boards/:boardId/automations";
  const item = `${base}/:ruleId`;
  app.get(
    base,
    {
      schema: {
        params: board,
        querystring: automationQuerySchema,
        response: { 200: automationPageSchema, default: apiErrorSchema },
      },
    },
    async (request) => {
      auth(request);
      return rules.list(request.params, request.query);
    },
  );
  app.get(
    `${base}/runs`,
    {
      schema: {
        params: board,
        querystring: automationRunQuerySchema,
        response: { 200: automationRunPageSchema, default: apiErrorSchema },
      },
    },
    async (request) => {
      auth(request);
      return rules.runs(request.params, request.query);
    },
  );
  app.post(
    base,
    {
      schema: {
        params: board,
        headers: z.object({ "idempotency-key": resourceIdSchema.optional() }),
        body: newAutomationSchema,
        response: { 201: automationSchema, default: apiErrorSchema },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(rules.save(auth(request).id, request.params, request.body, request.headers["idempotency-key"])),
  );
  app.get(
    item,
    { schema: { params: rule, response: { 200: automationSchema, default: apiErrorSchema } } },
    async (request) => {
      auth(request);
      return rules.get(request.params, request.params.ruleId);
    },
  );
  app.patch(
    item,
    {
      schema: {
        params: rule,
        body: editAutomationSchema,
        response: { 200: automationSchema, default: apiErrorSchema },
      },
    },
    async (request) => rules.edit(auth(request).id, request.params, request.params.ruleId, request.body),
  );
  for (const action of ["archive", "restore"] as const) {
    app.post(
      `${item}/${action}`,
      {
        schema: {
          params: rule,
          body: versionInputSchema,
          response: { 200: automationSchema, default: apiErrorSchema },
        },
      },
      async (request) =>
        rules.archive(
          auth(request).id,
          request.params,
          request.params.ruleId,
          request.body.revision,
          action === "archive",
        ),
    );
  }
}
