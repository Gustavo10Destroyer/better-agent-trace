import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyRequest,
  RawReplyDefaultExpression,
  RawRequestDefaultExpression,
  RawServerDefault,
} from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Actors } from "../modules/actors.js";
import type { AgentTraceDb } from "../infra/database.js";
import { DomainError } from "../modules/errors.js";
import { requireWorkspaceAccess } from "../modules/workspace-access.js";

export type LocalApp = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression<RawServerDefault>,
  RawReplyDefaultExpression<RawServerDefault>,
  FastifyBaseLogger,
  ZodTypeProvider
>;

function localUrls(port: number) {
  return ["127.0.0.1", "localhost"].map((host) => new URL(`http://${host}:${port}`));
}

export function protectLocalAccess(app: LocalApp, actors: Actors, db: AgentTraceDb, apiPort: number, webPort?: number) {
  const devOrigins = webPort ? localUrls(webPort).map((url) => url.origin) : [];
  const cookie = `agent_trace_${apiPort}`;

  app.addHook("onRequest", async (request) => {
    const address = app.server.address();
    const urls = localUrls(apiPort || (typeof address === "object" && address ? address.port : 0));
    const host = request.headers.host?.toLowerCase();
    if (!urls.some((url) => url.host === host)) {
      throw new DomainError(403, "HOST_NOT_ALLOWED", "Use the configured loopback address.");
    }
    const origin = request.headers.origin;
    if (origin !== undefined && !devOrigins.includes(origin) && !urls.some((url) => url.origin === origin)) {
      throw new DomainError(403, "ORIGIN_NOT_ALLOWED", "The request origin is not permitted.");
    }
  });

  function bearer(request: FastifyRequest) {
    return /^Bearer ([^\s]+)$/i.exec(request.headers.authorization ?? "")?.[1];
  }

  function authenticate(request: FastifyRequest) {
    if (request.headers.authorization !== undefined) return actors.authenticate(bearer(request));
    const token = request.cookies[cookie];
    if (token && request.method !== "GET" && request.method !== "HEAD" && !request.headers.origin) {
      throw new DomainError(403, "ORIGIN_REQUIRED", "Browser mutations require a local origin.");
    }
    return actors.authenticateBrowser(token);
  }

  function auth(request: FastifyRequest) {
    const actor = authenticate(request);
    const params = request.params as { workspaceId?: string } | undefined;
    if (params?.workspaceId) {
      requireWorkspaceAccess(db, actor, params.workspaceId, request.method !== "GET" && request.method !== "HEAD");
    }
    return actor;
  }

  function authSocket(request: FastifyRequest, token: string | undefined) {
    if (token !== undefined) return actors.authenticate(token);
    if (request.headers.authorization !== undefined) return actors.authenticate(bearer(request));
    if (!request.headers.origin)
      throw new DomainError(403, "ORIGIN_REQUIRED", "Browser subscriptions require a local origin.");
    return actors.authenticateBrowser(request.cookies[cookie]);
  }

  return { auth, authSocket, bearer, cookie };
}

export type LocalAccess = ReturnType<typeof protectLocalAccess>;
