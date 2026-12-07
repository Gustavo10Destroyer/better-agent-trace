import {
  apiErrorSchema,
  bindingPageSchema,
  createWorkspaceSchema,
  directoryBindingSchema,
  directoryInputSchema,
  editWorkspaceSchema,
  pageQuerySchema,
  resolvedWorkspaceSchema,
  reportSessionStatusSchema,
  resourceIdSchema,
  sessionPageQuerySchema,
  sessionPageSchema,
  sessionOperationalStatusSchema,
  sessionStatusSnapshotSchema,
  sessionSchema,
  startSessionSchema,
  versionInputSchema,
  workspacePageQuerySchema,
  workspacePageSchema,
  workspaceSchema,
} from "@agent-trace/contracts";
import { z } from "zod";
import type { SessionStatus } from "../modules/session-status.js";
import type { Sessions } from "../modules/sessions.js";
import type { Workspaces } from "../modules/workspaces.js";
import { DomainError } from "../modules/errors.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspaceParams = z.object({ workspaceId: resourceIdSchema });
const bindingParams = workspaceParams.extend({ bindingId: resourceIdSchema });
const sessionParams = workspaceParams.extend({ sessionId: resourceIdSchema });
const newResourceHeaders = z.object({ "idempotency-key": resourceIdSchema.optional() });

export function registerWorkspaceRoutes(
  app: LocalApp,
  workspaces: Workspaces,
  sessions: Sessions,
  sessionStatus: SessionStatus,
  { auth }: LocalAccess,
) {
  app.get(
    "/api/v1/workspaces",
    {
      schema: {
        querystring: workspacePageQuerySchema,
        response: { 200: workspacePageSchema, default: apiErrorSchema },
      },
    },
    async (req) => {
      return workspaces.list(req.query, auth(req));
    },
  );

  app.post(
    "/api/v1/workspaces",
    {
      schema: {
        body: createWorkspaceSchema,
        headers: newResourceHeaders,
        response: { 201: workspaceSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const actor = auth(req);
      if (actor.limitedToWorkspaces)
        throw new DomainError(403, "WORKSPACE_CREATE_FORBIDDEN", "Ask the host to create the workspace.");
      const workspace = workspaces.create(actor.id, req.body, req.headers["idempotency-key"]);
      return reply.code(201).send(workspace);
    },
  );

  app.post(
    "/api/v1/workspaces/resolve",
    {
      schema: { body: directoryInputSchema, response: { 200: resolvedWorkspaceSchema, default: apiErrorSchema } },
    },
    async (req) => {
      return workspaces.resolve(req.body.path, auth(req), req.body.hostId);
    },
  );

  app.get(
    "/api/v1/workspaces/:workspaceId",
    {
      schema: { params: workspaceParams, response: { 200: workspaceSchema, default: apiErrorSchema } },
    },
    async (req) => {
      return workspaces.get(req.params.workspaceId, auth(req));
    },
  );

  app.patch(
    "/api/v1/workspaces/:workspaceId",
    {
      schema: {
        params: workspaceParams,
        body: editWorkspaceSchema,
        response: { 200: workspaceSchema, default: apiErrorSchema },
      },
    },
    async (req) => workspaces.edit(auth(req).id, req.params.workspaceId, req.body),
  );

  for (const action of ["archive", "restore"] as const) {
    app.post(
      `/api/v1/workspaces/:workspaceId/${action}`,
      {
        schema: {
          params: workspaceParams,
          body: versionInputSchema,
          response: { 200: workspaceSchema, default: apiErrorSchema },
        },
      },
      async (req) =>
        workspaces.setArchived(auth(req).id, req.params.workspaceId, req.body.revision, action === "archive"),
    );
  }

  app.get(
    "/api/v1/workspaces/:workspaceId/bindings",
    {
      schema: {
        params: workspaceParams,
        querystring: pageQuerySchema,
        response: { 200: bindingPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => {
      return workspaces.listBindings(req.params.workspaceId, req.query, auth(req));
    },
  );

  app.post(
    "/api/v1/workspaces/:workspaceId/bindings",
    {
      schema: {
        params: workspaceParams,
        body: directoryInputSchema,
        headers: newResourceHeaders,
        response: { 201: directoryBindingSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const binding = workspaces.addBinding(
        auth(req),
        req.params.workspaceId,
        req.body.path,
        req.headers["idempotency-key"],
        req.body.hostId,
      );
      return reply.code(201).send(binding);
    },
  );

  app.get(
    "/api/v1/workspaces/:workspaceId/bindings/:bindingId",
    {
      schema: { params: bindingParams, response: { 200: directoryBindingSchema, default: apiErrorSchema } },
    },
    async (req) => {
      return workspaces.getBinding(req.params.workspaceId, req.params.bindingId, auth(req));
    },
  );

  for (const action of ["archive", "restore"] as const) {
    app.post(
      `/api/v1/workspaces/:workspaceId/bindings/:bindingId/${action}`,
      {
        schema: {
          params: bindingParams,
          body: versionInputSchema,
          response: { 200: directoryBindingSchema, default: apiErrorSchema },
        },
      },
      async (req) =>
        workspaces.setBindingArchived(
          auth(req),
          req.params.workspaceId,
          req.params.bindingId,
          req.body.revision,
          action === "archive",
        ),
    );
  }

  app.get(
    "/api/v1/workspaces/:workspaceId/sessions",
    {
      schema: {
        params: workspaceParams,
        querystring: sessionPageQuerySchema,
        response: { 200: sessionPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => {
      auth(req);
      return sessions.list(req.params.workspaceId, req.query);
    },
  );

  app.post(
    "/api/v1/workspaces/:workspaceId/sessions",
    {
      schema: {
        params: workspaceParams,
        headers: newResourceHeaders,
        body: startSessionSchema,
        response: { 201: sessionSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const session = sessions.start(
        auth(req),
        req.params.workspaceId,
        req.headers["idempotency-key"],
        req.body.hostId,
      );
      return reply.code(201).send(session);
    },
  );

  app.get(
    "/api/v1/workspaces/:workspaceId/sessions/:sessionId",
    {
      schema: { params: sessionParams, response: { 200: sessionSchema, default: apiErrorSchema } },
    },
    async (req) => {
      auth(req);
      return sessions.get(req.params.workspaceId, req.params.sessionId);
    },
  );

  app.get(
    "/api/v1/workspaces/:workspaceId/sessions/:sessionId/operational-status",
    { schema: { params: sessionParams, response: { 200: sessionStatusSnapshotSchema, default: apiErrorSchema } } },
    async (req) => {
      auth(req);
      return sessionStatus.get(req.params.workspaceId, req.params.sessionId);
    },
  );
  app.post(
    "/api/v1/workspaces/:workspaceId/sessions/:sessionId/operational-status",
    {
      schema: {
        params: sessionParams,
        body: reportSessionStatusSchema,
        response: { 200: sessionOperationalStatusSchema, default: apiErrorSchema },
      },
    },
    async (req) => sessionStatus.report(auth(req), req.params.workspaceId, req.params.sessionId, req.body),
  );

  app.post(
    "/api/v1/workspaces/:workspaceId/sessions/:sessionId/end",
    {
      schema: {
        params: sessionParams,
        body: versionInputSchema,
        response: { 200: sessionSchema, default: apiErrorSchema },
      },
    },
    async (req) => sessions.end(auth(req), req.params.workspaceId, req.params.sessionId, req.body.revision),
  );
}
