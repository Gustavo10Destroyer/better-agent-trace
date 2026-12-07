import { apiErrorSchema, healthSchema } from "@agent-trace/contracts";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import websocket from "@fastify/websocket";
import Fastify from "fastify";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";

import { registerActorRoutes } from "./http/actor-routes.js";
import { registerAttachmentRoutes } from "./http/attachment-routes.js";
import { registerAutomationRoutes } from "./http/automation-routes.js";
import { registerBulkRoutes } from "./http/bulk-routes.js";
import { registerCardDetailRoutes } from "./http/card-detail-routes.js";
import { registerCardResourceRoutes } from "./http/card-resource-routes.js";
import { registerCoordinationRoutes } from "./http/coordination-routes.js";
import { registerKnowledgeRoutes } from "./http/knowledge-routes.js";
import { registerExecutionHostRoutes } from "./http/execution-host-routes.js";
import { registerGitContextRoutes } from "./http/git-context-routes.js";
import { registerKanbanRoutes } from "./http/kanban-routes.js";
import { registerMessagingRoutes } from "./http/messaging-routes.js";
import { protectLocalAccess } from "./http/local-access.js";
import { registerParticipantRoutes } from "./http/participant-routes.js";
import { registerSearchRoutes } from "./http/search-routes.js";
import { registerTaskRoutes } from "./http/task-routes.js";
import { registerTemplateRoutes } from "./http/template-routes.js";
import { registerWorkspaceRoutes } from "./http/workspace-routes.js";
import { messagingPolicy, reservationLeaseMs, taskPolicy } from "./infra/local-config.js";
import { registerReservationRoutes } from "./http/reservation-routes.js";
import { Reservations } from "./modules/reservations.js";
import { ReservationAccess } from "./modules/reservation-access.js";
import { openDatabase } from "./infra/database.js";
import { AttachmentFiles, maxUploadBytes } from "./modules/attachment-files.js";
import { Attachments } from "./modules/attachments.js";
import { Actors } from "./modules/actors.js";
import { AutomationRules } from "./modules/automation-rules.js";
import { AutomationRunner } from "./modules/automation-runner.js";
import { BoardCatalog } from "./modules/board-catalog.js";
import { BulkCards } from "./modules/bulk-cards.js";
import { CardDetailService } from "./modules/card-details.js";
import { CardResources } from "./modules/card-resources.js";
import { CoordinationOverview } from "./modules/coordination-overview.js";
import { DomainError } from "./modules/errors.js";
import { GitContexts } from "./modules/git-context.js";
import { Knowledge } from "./modules/knowledge.js";
import { KnowledgeReferences } from "./modules/knowledge-references.js";
import { Kanban } from "./modules/kanban.js";
import { Search } from "./modules/search.js";
import { Conversations } from "./modules/conversations.js";
import { Messages } from "./modules/messages.js";
import { ExecutionHosts } from "./modules/execution-hosts.js";
import { SessionStatus } from "./modules/session-status.js";
import { Sessions } from "./modules/sessions.js";
import { Participants } from "./modules/participants.js";
import { reapTaskLeases } from "./modules/task-leases.js";
import { Tasks } from "./modules/tasks.js";
import { Templates } from "./modules/templates.js";
import { Workspaces } from "./modules/workspaces.js";

import { registerWorkspaceStream } from "./realtime/workspace-stream.js";

interface AppOptions {
  dataDir: string;
  port: number;
  devWebPort?: number;
  webRoot?: string;
  publicOrigin?: URL;
  logger?: boolean;
  taskExecution?: ReturnType<typeof taskPolicy>;
  messaging?: ReturnType<typeof messagingPolicy>;
  resourceLeaseDuration?: number;
}

export async function createApp({
  dataDir,
  port,
  devWebPort,
  webRoot,
  publicOrigin,
  logger = false,
  taskExecution = taskPolicy(),
  messaging = messagingPolicy(),
  resourceLeaseDuration = reservationLeaseMs(),
}: AppOptions) {
  const store = openDatabase(dataDir);
  const app = Fastify({
    logger,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  }).withTypeProvider<ZodTypeProvider>();

  app.addHook("onClose", async () => store.close());

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  try {
    const actors = new Actors(store.db, store.hostToken);
    await app.register(cookie);
    await app.register(websocket, { options: { maxPayload: 4096 } });
    const uploadLimit = maxUploadBytes();
    const attachmentFiles = new AttachmentFiles(dataDir, uploadLimit);
    const reservations = new Reservations(store.db, resourceLeaseDuration);
    await app.register(multipart, {
      throwFileSizeLimit: false,
      limits: {
        fileSize: uploadLimit + 1,
        files: 1,
        fields: 0,
        parts: 1,
        headerPairs: 32,
      },
    });
    const access = protectLocalAccess(app, actors, store.db, port, devWebPort, publicOrigin);

    await app.register(swagger, {
      openapi: {
        info: { title: "Agent Trace API", version: "1.0.0" },
        openapi: "3.1.0",
        security: [{ Bearer: [] }, { HostCookie: [] }],
        components: {
          securitySchemes: {
            Bearer: { type: "http", scheme: "bearer" },
            HostCookie: { type: "apiKey", in: "cookie", name: access.cookie },
          },
        },
      },
      transform: jsonSchemaTransform,
    });

    app.setNotFoundHandler((request, reply) =>
      reply.code(404).send({ error: { code: "NOT_FOUND", message: "Route not found.", requestId: request.id } }),
    );

    app.setErrorHandler((error, request, reply) => {
      if (error instanceof DomainError) {
        if (error.retryAfter !== undefined) reply.header("Retry-After", String(error.retryAfter));
        return reply
          .code(error.status)
          .send({ error: { code: error.code, message: error.message, requestId: request.id } });
      }
      const statusCode =
        typeof error === "object" && error !== null && "statusCode" in error ? error.statusCode : undefined;
      const status =
        typeof statusCode === "number" && Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
          ? statusCode
          : 500;
      if (status >= 500) request.log.error({ status }, "Request failed");
      const message = status >= 500 ? "Internal server error." : "Request could not be processed.";
      return reply.code(status).send({
        error: { code: status >= 500 ? "INTERNAL_ERROR" : "INVALID_REQUEST", message, requestId: request.id },
      });
    });

    app.get(
      "/api/v1/health",
      {
        schema: {
          security: [],
          description: "Check whether the local service is responding.",
          response: { 200: healthSchema, default: apiErrorSchema },
        },
      },
      async () => ({ status: "ok" as const }),
    );

    app.get("/api/v1/openapi.json", { schema: { hide: true } }, async () => app.swagger());

    registerActorRoutes(app, actors, access);
    registerParticipantRoutes(app, new Participants(store.db), access);
    registerExecutionHostRoutes(app, new ExecutionHosts(store.db), access);
    const sessions = new Sessions(store.db);
    registerWorkspaceRoutes(app, new Workspaces(store.db), sessions, new SessionStatus(store.db, sessions), access);

    const kanban = new Kanban(store.db);
    registerKanbanRoutes(app, kanban, access);
    registerTaskRoutes(app, new Tasks(store.db, kanban, taskExecution), access);
    const presence = registerWorkspaceStream(app, store.db, access);
    registerCoordinationRoutes(app, new CoordinationOverview(store.db, presence), access);
    registerMessagingRoutes(
      app,
      new Conversations(store.db),
      new Messages(store.db, messaging, attachmentFiles, presence),
      access,
    );
    registerKnowledgeRoutes(app, store.db, new Knowledge(store.db), new KnowledgeReferences(store.db), access);
    registerTemplateRoutes(app, new Templates(store.db), access);
    registerSearchRoutes(app, new Search(store.db), access);
    const cardDetails = new CardDetailService(store.db);
    registerCardDetailRoutes(app, cardDetails, new BoardCatalog(store.db), kanban, access);
    registerCardResourceRoutes(app, cardDetails, new CardResources(store.db), access);
    registerBulkRoutes(app, new BulkCards(store.db, kanban, cardDetails), access);
    registerAutomationRoutes(app, new AutomationRules(store.db), access);
    const automation = new AutomationRunner(store.db, kanban, cardDetails);
    let timer: ReturnType<typeof setInterval> | undefined;
    app.addHook("onReady", async () => {
      timer = setInterval(() => {
        try {
          automation.tick();
        } catch {
          app.log.warn("Automation processing will retry");
        }
      }, 500).unref();
    });
    app.addHook("preClose", async () => clearInterval(timer));

    let leaseTimer: ReturnType<typeof setInterval> | undefined;
    const expireLeases = () => {
      try {
        reapTaskLeases(store.db);
      } catch {
        app.log.warn("Task lease expiration will retry");
      }
      try {
        reservations.reap();
      } catch {
        app.log.warn("Resource reservation expiration will retry");
      }
    };
    app.addHook("onReady", async () => {
      expireLeases();
      leaseTimer = setInterval(expireLeases, 2_000).unref();
    });
    app.addHook("preClose", async () => clearInterval(leaseTimer));

    registerAttachmentRoutes(app, new Attachments(store.db, attachmentFiles), access);
    registerReservationRoutes(app, reservations, new ReservationAccess(store.db), access);
    registerGitContextRoutes(app, new GitContexts(store.db), access);

    if (webRoot) await app.register(fastifyStatic, { root: webRoot, wildcard: false });

    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}
