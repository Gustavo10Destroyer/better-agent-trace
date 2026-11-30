import { apiErrorSchema, healthSchema } from "@agent-trace/contracts";
import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import Fastify from "fastify";
import { jsonSchemaTransform, serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import type { ZodTypeProvider } from "fastify-type-provider-zod";

export async function createApp({ webRoot, logger = false }: { webRoot?: string; logger?: boolean } = {}) {
  const app = Fastify({
    logger,
    logController: new Fastify.LogController({ disableRequestLogging: true }),
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(swagger, {
    openapi: { info: { title: "Agent Trace API", version: "1.0.0" }, openapi: "3.1.0" },
    transform: jsonSchemaTransform,
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({ error: { code: "NOT_FOUND", message: "Route not found.", requestId: request.id } }),
  );

  app.setErrorHandler((error, request, reply) => {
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
        description: "Check whether the local service is responding.",
        response: { 200: healthSchema, default: apiErrorSchema },
      },
    },
    async () => ({ status: "ok" as const }),
  );

  app.get("/api/v1/openapi.json", { schema: { hide: true } }, async () => app.swagger());

  if (webRoot) await app.register(fastifyStatic, { root: webRoot, wildcard: false });

  return app;
}
