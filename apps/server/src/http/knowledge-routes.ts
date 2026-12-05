import { z } from "zod";
import {
  agentHistoryPageSchema,
  agentHistoryQuerySchema,
  apiErrorSchema,
  artifactPageQuerySchema,
  artifactPageSchema,
  artifactSchema,
  checkpointFilterSchema,
  checkpointPageQuerySchema,
  checkpointPageSchema,
  checkpointSchema,
  createArtifactSchema,
  createCheckpointSchema,
  createTraceSchema,
  editTraceSchema,
  eventEnvelopeSchema,
  workspaceCursorSchema,
  workspaceHistoryPageSchema,
  workspaceHistoryQuerySchema,
  referencePageQuerySchema,
  referencePageSchema,
  resourceIdSchema,
  tracePageQuerySchema,
  tracePageSchema,
  traceRevisionPageSchema,
  traceRevisionQuerySchema,
  traceSchema,
  versionInputSchema,
} from "@agent-trace/contracts";
import type { Knowledge } from "../modules/knowledge.js";
import type { KnowledgeReferences } from "../modules/knowledge-references.js";
import type { AgentTraceDb } from "../infra/database.js";
import { DomainError } from "../modules/errors.js";
import { agentHistory, latestSequence, workspaceEvent, workspaceHistory } from "../modules/events.js";
import { requireWorkspaceAccess } from "../modules/workspace-access.js";
import { getWorkspace } from "../modules/workspaces.js";
import { idempotencyHeaders } from "./card-detail-routes.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspace = z.object({ workspaceId: resourceIdSchema });
const item = workspace.extend({ id: resourceIdSchema });
const response = <T extends z.ZodType>(schema: T) => ({ 200: schema, default: apiErrorSchema });
const created = <T extends z.ZodType>(schema: T) => ({ 201: schema, default: apiErrorSchema });

export function registerKnowledgeRoutes(
  app: LocalApp,
  db: AgentTraceDb,
  knowledge: Knowledge,
  references: KnowledgeReferences,
  { auth }: LocalAccess,
) {
  const root = "/api/v1/workspaces/:workspaceId";

  app.get(
    "/api/v1/agent-history",
    { schema: { querystring: agentHistoryQuerySchema, response: response(agentHistoryPageSchema) } },
    async (req) => {
      const actor = auth(req);
      if (req.query.workspaceId) {
        requireWorkspaceAccess(db, actor, req.query.workspaceId);
        getWorkspace(db, req.query.workspaceId);
      }
      return agentHistory(db, actor, req.query);
    },
  );

  app.get(
    `${root}/events/cursor`,
    { schema: { params: workspace, response: response(workspaceCursorSchema) } },
    async (req) => {
      auth(req);
      getWorkspace(db, req.params.workspaceId);
      return { sequence: latestSequence(db, req.params.workspaceId) };
    },
  );

  app.get(
    `${root}/history`,
    {
      schema: {
        params: workspace,
        querystring: workspaceHistoryQuerySchema,
        response: response(workspaceHistoryPageSchema),
      },
    },
    async (req) => {
      auth(req);
      getWorkspace(db, req.params.workspaceId);
      return workspaceHistory(db, req.params.workspaceId, req.query);
    },
  );
  app.get(`${root}/history/:id`, { schema: { params: item, response: response(eventEnvelopeSchema) } }, async (req) => {
    auth(req);
    getWorkspace(db, req.params.workspaceId);
    const event = workspaceEvent(db, req.params.workspaceId, req.params.id);
    if (!event) throw new DomainError(404, "EVENT_NOT_FOUND", "The event was not found in this workspace.");
    return event;
  });

  const timeline = `${root}/timeline`;
  app.get(
    timeline,
    { schema: { params: workspace, querystring: tracePageQuerySchema, response: response(tracePageSchema) } },
    async (req) => {
      auth(req);
      return knowledge.traces(req.params.workspaceId, req.query);
    },
  );
  app.post(
    timeline,
    {
      schema: {
        params: workspace,
        headers: idempotencyHeaders,
        body: createTraceSchema,
        response: created(traceSchema),
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(knowledge.createTrace(auth(req), req.params.workspaceId, req.body, req.headers["idempotency-key"])),
  );
  app.get(`${timeline}/:id`, { schema: { params: item, response: response(traceSchema) } }, async (req) => {
    auth(req);
    return knowledge.trace(req.params.workspaceId, req.params.id);
  });
  app.patch(
    `${timeline}/:id`,
    { schema: { params: item, body: editTraceSchema, response: response(traceSchema) } },
    async (req) => knowledge.editTrace(auth(req), req.params.workspaceId, req.params.id, req.body),
  );
  app.get(
    `${timeline}/:id/revisions`,
    { schema: { params: item, querystring: traceRevisionQuerySchema, response: response(traceRevisionPageSchema) } },
    async (req) => {
      auth(req);
      return knowledge.revisions(req.params.workspaceId, req.params.id, req.query.before, req.query.limit);
    },
  );
  for (const action of ["archive", "restore"] as const) {
    app.post(
      `${timeline}/:id/${action}`,
      { schema: { params: item, body: versionInputSchema, response: response(traceSchema) } },
      async (req) =>
        knowledge.archiveTrace(
          auth(req),
          req.params.workspaceId,
          req.params.id,
          req.body.revision,
          action === "archive",
        ),
    );
  }

  const checkpoints = `${root}/checkpoints`;
  app.get(
    checkpoints,
    { schema: { params: workspace, querystring: checkpointPageQuerySchema, response: response(checkpointPageSchema) } },
    async (req) => {
      auth(req);
      return knowledge.checkpoints(req.params.workspaceId, req.query);
    },
  );
  app.get(
    `${checkpoints}/latest`,
    {
      schema: {
        params: workspace,
        querystring: checkpointFilterSchema,
        response: response(checkpointSchema.nullable()),
      },
    },
    async (req) => {
      auth(req);
      return knowledge.latestCheckpoint(req.params.workspaceId, req.query);
    },
  );
  app.get(`${checkpoints}/:id`, { schema: { params: item, response: response(checkpointSchema) } }, async (req) => {
    auth(req);
    return knowledge.checkpoint(req.params.workspaceId, req.params.id);
  });
  app.post(
    checkpoints,
    {
      schema: {
        params: workspace,
        headers: idempotencyHeaders,
        body: createCheckpointSchema,
        response: created(checkpointSchema),
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(knowledge.createCheckpoint(auth(req), req.params.workspaceId, req.body, req.headers["idempotency-key"])),
  );

  const artifacts = `${root}/artifacts`;
  app.get(
    artifacts,
    { schema: { params: workspace, querystring: artifactPageQuerySchema, response: response(artifactPageSchema) } },
    async (req) => {
      auth(req);
      return references.artifacts(req.params.workspaceId, req.query);
    },
  );
  app.get(`${artifacts}/:id`, { schema: { params: item, response: response(artifactSchema) } }, async (req) => {
    auth(req);
    return references.artifact(req.params.workspaceId, req.params.id);
  });
  app.post(
    artifacts,
    {
      schema: {
        params: workspace,
        headers: idempotencyHeaders,
        body: createArtifactSchema,
        response: created(artifactSchema),
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(references.createArtifact(auth(req), req.params.workspaceId, req.body, req.headers["idempotency-key"])),
  );
  app.get(
    `${root}/references`,
    { schema: { params: workspace, querystring: referencePageQuerySchema, response: response(referencePageSchema) } },
    async (req) => {
      auth(req);
      return references.list(req.params.workspaceId, req.query);
    },
  );
}
