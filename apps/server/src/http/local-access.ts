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
import { DomainError } from "../modules/errors.js";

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

export function protectLocalAccess(app: LocalApp, actors: Actors, apiPort: number, webPort?: number) {
  const hosts = new Set(localUrls(apiPort).map((url) => url.host));
  const origins = new Set([...localUrls(apiPort), ...(webPort ? localUrls(webPort) : [])].map((url) => url.origin));
  const cookie = `agent_trace_${apiPort}`;

  app.addHook("onRequest", async (request) => {
    if (!request.headers.host || !hosts.has(request.headers.host.toLowerCase())) {
      throw new DomainError(403, "HOST_NOT_ALLOWED", "Use the configured loopback address.");
    }
    if (request.headers.origin !== undefined && !origins.has(request.headers.origin)) {
      throw new DomainError(403, "ORIGIN_NOT_ALLOWED", "The request origin is not permitted.");
    }
  });

  function bearer(request: FastifyRequest) {
    return /^Bearer ([^\s]+)$/i.exec(request.headers.authorization ?? "")?.[1];
  }

  function auth(request: FastifyRequest) {
    if (request.headers.authorization !== undefined) return actors.authenticate(bearer(request));
    const token = request.cookies[cookie];
    if (token && request.method !== "GET" && request.method !== "HEAD" && !request.headers.origin) {
      throw new DomainError(403, "ORIGIN_REQUIRED", "Browser mutations require a local origin.");
    }
    return actors.authenticateBrowser(token);
  }

  return { auth, bearer, cookie };
}

export type LocalAccess = ReturnType<typeof protectLocalAccess>;
