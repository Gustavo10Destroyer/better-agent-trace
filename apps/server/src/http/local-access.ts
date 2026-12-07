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

export function protectLocalAccess(
  app: LocalApp,
  actors: Actors,
  db: AgentTraceDb,
  apiPort: number,
  webPort?: number,
  publicOrigin?: URL,
) {
  const devOrigins = webPort ? localUrls(webPort).map((url) => url.origin) : [];
  const cookie = `agent_trace_${apiPort}`;
  if (publicOrigin && localUrls(apiPort).some(({ host }) => host === publicOrigin.host)) {
    throw new Error("AGENT_TRACE_PUBLIC_ORIGIN must use a different address from the loopback API.");
  }

  function publicRequest(request: FastifyRequest) {
    return publicOrigin !== undefined && request.headers.host?.toLowerCase() === publicOrigin.host;
  }

  app.addHook("onRequest", async (request) => {
    const origin = request.headers.origin;
    if (publicOrigin && publicRequest(request)) {
      const peer = request.raw.socket.remoteAddress;
      if (
        (peer !== "127.0.0.1" && peer !== "::1" && peer !== "::ffff:127.0.0.1") ||
        request.headers["x-forwarded-proto"] !== "https"
      ) {
        throw new DomainError(
          403,
          "HTTPS_PROXY_REQUIRED",
          "The public origin requires the configured local HTTPS proxy.",
        );
      }
      if (origin !== undefined && origin !== publicOrigin.origin) {
        throw new DomainError(403, "ORIGIN_NOT_ALLOWED", "The request origin is not permitted.");
      }
      return;
    }
    const address = app.server.address();
    const urls = localUrls(apiPort || (typeof address === "object" && address ? address.port : 0));
    const host = request.headers.host?.toLowerCase();
    if (!urls.some((url) => url.host === host)) {
      throw new DomainError(403, "HOST_NOT_ALLOWED", "Use a configured Agent Trace address.");
    }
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
      throw new DomainError(403, "ORIGIN_REQUIRED", "Browser mutations require an allowed origin.");
    }
    return actors.authenticateBrowser(token, publicRequest(request));
  }

  function auth(request: FastifyRequest, write = request.method !== "GET" && request.method !== "HEAD") {
    const actor = authenticate(request);
    const params = request.params as { workspaceId?: string } | undefined;
    if (params?.workspaceId) {
      requireWorkspaceAccess(db, actor, params.workspaceId, write);
    }
    return actor;
  }

  function authSocket(request: FastifyRequest, token: string | undefined) {
    if (token !== undefined) return actors.authenticate(token);
    if (request.headers.authorization !== undefined) return actors.authenticate(bearer(request));
    if (!request.headers.origin)
      throw new DomainError(403, "ORIGIN_REQUIRED", "Browser subscriptions require an allowed origin.");
    return actors.authenticateBrowser(request.cookies[cookie], publicRequest(request));
  }

  return { auth, authSocket, bearer, cookie, publicRequest };
}

export type LocalAccess = ReturnType<typeof protectLocalAccess>;
