import { z } from "zod";
import {
  createRepositorySchema,
  decideReservationAccessSchema,
  gitCommitSchema,
  releaseReservationSchema,
  reportGitContextSchema,
  requestReservationAccessSchema,
  reservationConflictsQuerySchema,
  resourceReservationQuerySchema,
  reserveResourcesSchema,
} from "@agent-trace/contracts";
import { collectGitContext } from "../../git-context.js";
import { cursorField, defineTool, idempotencyField, limitField, page, requireValue, workspaceField } from "./shared.js";

const reservationId = z.uuidv4();
const resourceSet = reserveResourcesSchema.omit({ sessionId: true });
const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("list"),
    workspaceId: workspaceField,
    cursor: cursorField,
    limit: limitField,
    state: resourceReservationQuerySchema.shape.state,
    actorId: resourceReservationQuerySchema.shape.actorId,
  }),
  z.strictObject({
    action: z.literal("conflicts"),
    workspaceId: workspaceField,
    request: reservationConflictsQuerySchema.omit({ sessionId: true }),
  }),
  z.strictObject({
    action: z.literal("reserve"),
    workspaceId: workspaceField,
    reservation: resourceSet,
    key: idempotencyField,
  }),
  z.strictObject({ action: z.literal("renew"), workspaceId: workspaceField, reservationId }),
  z.strictObject({
    action: z.literal("release"),
    workspaceId: workspaceField,
    reservationId,
    release: releaseReservationSchema.optional(),
  }),
  z.strictObject({
    action: z.literal("access_requests"),
    workspaceId: workspaceField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("request_access"),
    workspaceId: workspaceField,
    reservationId,
    request: requestReservationAccessSchema,
  }),
  z.strictObject({
    action: z.literal("decide_access"),
    workspaceId: workspaceField,
    id: z.uuidv4(),
    decision: decideReservationAccessSchema,
  }),
  z.strictObject({
    action: z.literal("repositories"),
    workspaceId: workspaceField,
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("register_repository"),
    workspaceId: workspaceField,
    repository: createRepositorySchema,
  }),
  z.strictObject({
    action: z.literal("git_collect"),
    workspaceId: workspaceField,
    baseCommit: gitCommitSchema.optional(),
  }),
  z.strictObject({
    action: z.literal("git_report"),
    workspaceId: workspaceField,
    report: reportGitContextSchema.omit({ sessionId: true }),
  }),
  z.strictObject({ action: z.literal("git_conflicts"), workspaceId: workspaceField, id: z.uuidv4() }),
]);

export const resourceTool = defineTool({
  name: "resource",
  description:
    "Check cooperative resource conflicts before changes. Reserve a whole resource bundle, renew or release it, negotiate access, and look up workspace repositories or Git context. Paths are relative to the registered repository. These reservations communicate authority among cooperating participants.",
  input,
  async run(input, context) {
    const { runtime, sessionKey, signal } = context;
    const { sdk, workspaceId, sessionId } = await runtime.read(sessionKey, input.workspaceId);
    switch (input.action) {
      case "list":
        return sdk.resources.list(
          workspaceId,
          { ...page(input), state: input.state, actorId: input.actorId },
          { signal },
        );
      case "conflicts":
        return sdk.resources.conflicts(workspaceId, { ...input.request, sessionId }, { signal });
      case "reserve": {
        const active = requireValue(
          await runtime.writeSession(sessionKey, workspaceId),
          "Attach an Agent Trace session before reserving resources.",
        );
        const lease = await sdk.resources.reserve(
          workspaceId,
          { ...input.reservation, sessionId: active },
          { key: input.key },
        );
        await runtime.trackResourceLease(sessionKey, workspaceId, lease);
        return lease;
      }
      case "renew": {
        const lease = await sdk.resources.renew(workspaceId, input.reservationId);
        await runtime.trackResourceLease(sessionKey, workspaceId, lease);
        return lease;
      }
      case "release": {
        const lease = await sdk.resources.release(workspaceId, input.reservationId, input.release);
        runtime.forgetResourceLease(sessionKey, workspaceId, lease);
        return lease;
      }
      case "access_requests":
        return sdk.resources.accessRequests(workspaceId, page(input), { signal });
      case "request_access":
        return sdk.resources.requestAccess(workspaceId, input.reservationId, input.request);
      case "decide_access":
        return sdk.resources.decideAccess(workspaceId, input.id, input.decision);
      case "repositories":
        return sdk.resources.repositories(workspaceId, page(input), { signal });
      case "register_repository":
        return sdk.resources.registerRepository(workspaceId, input.repository);
      case "git_collect":
        return collectGitContext(runtime.locationPath, { baseCommit: input.baseCommit });
      case "git_report": {
        const active = requireValue(
          await runtime.writeSession(sessionKey, workspaceId),
          "Attach an Agent Trace session before reporting Git context.",
        );
        return sdk.resources.reportGitContext(workspaceId, { ...input.report, sessionId: active });
      }
      case "git_conflicts":
        return sdk.resources.gitConflicts(workspaceId, input.id, { signal });
    }
  },
});
