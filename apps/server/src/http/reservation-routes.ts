import {
  apiErrorSchema,
  coordinationRepositoryPageSchema,
  coordinationRepositorySchema,
  createRepositorySchema,
  decideReservationAccessSchema,
  pageQuerySchema,
  releaseReservationSchema,
  renewReservationBatchResultSchema,
  renewReservationBatchSchema,
  requestReservationAccessSchema,
  reservationAccessPageSchema,
  reservationAccessQuerySchema,
  reservationAccessSchema,
  reservationConflictsQuerySchema,
  reservationConflictsSchema,
  reserveResourcesSchema,
  resourceIdSchema,
  resourceReservationPageSchema,
  resourceReservationQuerySchema,
  resourceReservationSchema,
} from "@agent-trace/contracts";
import { z } from "zod";
import type { ReservationAccess } from "../modules/reservation-access.js";
import type { Reservations } from "../modules/reservations.js";
import type { LocalAccess, LocalApp } from "./local-access.js";

const workspace = z.object({ workspaceId: resourceIdSchema });
const address = workspace.extend({ id: resourceIdSchema });
const root = "/api/v1/workspaces/:workspaceId";
const repositories = `${root}/coordinated-repositories`;
const reservations = `${root}/reservations`;

export function registerReservationRoutes(
  app: LocalApp,
  service: Reservations,
  access: ReservationAccess,
  { auth }: LocalAccess,
) {
  app.get(
    repositories,
    {
      schema: {
        params: workspace,
        querystring: pageQuerySchema,
        response: { 200: coordinationRepositoryPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => service.listRepositories(auth(req), req.params.workspaceId, req.query),
  );
  app.post(
    repositories,
    {
      schema: {
        params: workspace,
        body: createRepositorySchema,
        response: { 201: coordinationRepositorySchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => reply.code(201).send(service.createRepository(auth(req), req.params.workspaceId, req.body)),
  );
  app.get(
    reservations,
    {
      schema: {
        params: workspace,
        querystring: resourceReservationQuerySchema,
        response: { 200: resourceReservationPageSchema, default: apiErrorSchema },
      },
    },
    async (req) => service.list(auth(req), req.params.workspaceId, req.query),
  );
  app.post(
    reservations,
    {
      schema: {
        params: workspace,
        headers: z.object({ "idempotency-key": resourceIdSchema.optional() }),
        body: reserveResourcesSchema,
        response: { 201: resourceReservationSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(service.reserve(auth(req), req.params.workspaceId, req.body, req.headers["idempotency-key"])),
  );
  app.post(
    `${reservations}/conflicts`,
    {
      schema: {
        params: workspace,
        body: reservationConflictsQuerySchema,
        response: { 200: reservationConflictsSchema, default: apiErrorSchema },
      },
    },
    async (req) => service.preview(auth(req, false), req.params.workspaceId, req.body),
  );
  app.post(
    `${reservations}/renew`,
    {
      schema: {
        params: workspace,
        body: renewReservationBatchSchema,
        response: { 200: renewReservationBatchResultSchema, default: apiErrorSchema },
      },
    },
    async (req) => service.renewBatch(auth(req), req.params.workspaceId, req.body.ids),
  );
  app.post(
    `${reservations}/:id/renew`,
    {
      schema: { params: address, response: { 200: resourceReservationSchema, default: apiErrorSchema } },
    },
    async (req) => service.renew(auth(req), req.params.workspaceId, req.params.id),
  );
  app.post(
    `${reservations}/:id/release`,
    {
      schema: {
        params: address,
        body: releaseReservationSchema,
        response: { 200: resourceReservationSchema, default: apiErrorSchema },
      },
    },
    async (req) => service.release(auth(req), req.params.workspaceId, req.params.id, req.body),
  );

  app.get(
    `${reservations}/access`,
    {
      schema: {
        params: workspace,
        querystring: reservationAccessQuerySchema,
        response: { 200: reservationAccessPageSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return access.list(auth(req), req.params.workspaceId, req.query);
    },
  );
  app.post(
    `${reservations}/:id/access`,
    {
      schema: {
        params: address,
        body: requestReservationAccessSchema,
        response: { 201: reservationAccessSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return reply.code(201).send(access.request(auth(req), req.params.workspaceId, req.params.id, req.body));
    },
  );
  app.post(
    `${reservations}/access/:id/decision`,
    {
      schema: {
        params: address,
        body: decideReservationAccessSchema,
        response: { 200: reservationAccessSchema, default: apiErrorSchema },
      },
    },
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      return access.decide(auth(req), req.params.workspaceId, req.params.id, req.body);
    },
  );
}
