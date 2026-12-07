import {
  actorPageSchema,
  actorSchema,
  agentRegistrationSchema,
  apiErrorSchema,
  browserLoginSchema,
  browserLogoutSchema,
  capabilitiesSchema,
  editActorSchema,
  pageQuerySchema,
  registerAgentSchema,
  resourceIdSchema,
} from "@agent-trace/contracts";
import { z } from "zod";
import type { Actors } from "../modules/actors.js";
import { DomainError } from "../modules/errors.js";
import { capabilitiesFor } from "../modules/permissions.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const cookieSettings = { httpOnly: true, sameSite: "strict", path: "/api/v1" } as const;

export function registerActorRoutes(app: LocalApp, actors: Actors, access: LocalAccess) {
  app.post(
    "/api/v1/auth/host",
    {
      schema: { security: [], body: browserLoginSchema, response: { 200: actorSchema, default: apiErrorSchema } },
    },
    async (req, reply) => {
      const secure = access.publicRequest(req);
      const { actor, cookie, maxAge } = actors.signIn(req.body.token, secure);
      reply.header("Cache-Control", "no-store");
      reply.setCookie(access.cookie, cookie, {
        ...cookieSettings,
        secure,
        ...(maxAge ? { maxAge } : {}),
      });
      return actor;
    },
  );

  app.get(
    "/api/v1/actors",
    { schema: { querystring: pageQuerySchema, response: { 200: actorPageSchema, default: apiErrorSchema } } },
    async (req) => {
      access.auth(req);
      return actors.list(req.query);
    },
  );

  app.post(
    "/api/v1/auth/logout",
    {
      schema: { response: { 200: browserLogoutSchema, default: apiErrorSchema } },
    },
    async (req, reply) => {
      if (req.cookies[access.cookie] && !req.headers.origin) {
        throw new DomainError(403, "ORIGIN_REQUIRED", "Browser mutations require an allowed origin.");
      }
      actors.signOut(req.cookies[access.cookie]);
      reply.clearCookie(access.cookie, { ...cookieSettings, secure: access.publicRequest(req) });
      return { ok: true as const };
    },
  );

  app.post(
    "/api/v1/actors",
    {
      schema: {
        security: [],
        body: registerAgentSchema,
        response: { 201: agentRegistrationSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const authenticated = req.headers.authorization !== undefined || req.cookies[access.cookie];
      const unrestricted = authenticated ? access.auth(req).isHost === true : false;
      const issued = actors.register(req.body, unrestricted);
      return reply.header("Cache-Control", "no-store").code(201).send(issued);
    },
  );

  app.get(
    "/api/v1/actors/:actorId",
    {
      schema: {
        params: z.object({ actorId: resourceIdSchema }),
        response: { 200: actorSchema, default: apiErrorSchema },
      },
    },
    async (req) => {
      access.auth(req);
      return actors.get(req.params.actorId);
    },
  );

  app.get(
    "/api/v1/actors/me",
    {
      schema: { response: { 200: actorSchema, default: apiErrorSchema } },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return access.auth(req);
    },
  );

  app.get(
    "/api/v1/capabilities",
    {
      schema: { response: { 200: capabilitiesSchema, default: apiErrorSchema } },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return capabilitiesFor(access.auth(req));
    },
  );

  app.patch(
    "/api/v1/actors/me",
    {
      schema: { body: editActorSchema, response: { 200: actorSchema, default: apiErrorSchema } },
    },
    async (req) => actors.edit(access.auth(req), req.body),
  );

  app.post(
    "/api/v1/actors/me/credential",
    {
      schema: { security: [{ Bearer: [] }], response: { 200: agentRegistrationSchema, default: apiErrorSchema } },
    },
    async (req, reply) => {
      const token = access.bearer(req);
      if (!token) throw new DomainError(401, "UNAUTHORIZED", "An agent bearer credential is required.");
      reply.header("Cache-Control", "no-store");
      return actors.rotateCredential(token);
    },
  );
}
