import { z } from "zod";
import { reportSessionStatusSchema } from "@agent-trace/contracts";
import { agentCoordinationCapabilities } from "../instructions.js";
import { errorMessage, defineTool, limitField, cursorField, workspaceField } from "./shared.js";

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("coordination"),
    workspaceId: workspaceField,
  }),
  z.strictObject({
    action: z.literal("participants"),
    workspaceId: workspaceField,
    q: z.string().min(1).max(120).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
  z.strictObject({
    action: z.literal("session_status"),
    workspaceId: workspaceField,
    sessionId: z.uuidv4(),
  }),
  z.strictObject({
    action: z.literal("session_report"),
    workspaceId: workspaceField,
    revision: reportSessionStatusSchema.shape.revision,
    state: reportSessionStatusSchema.shape.state,
  }),
  z.strictObject({
    action: z.literal("status"),
    workspaceId: workspaceField,
  }),
  z.strictObject({
    action: z.literal("resolve"),
    path: z.string().min(1).optional().describe("Directory to resolve. Defaults to the project directory."),
  }),
  z.strictObject({
    action: z.literal("session_current"),
    workspaceId: workspaceField,
  }),
  z.strictObject({
    action: z.literal("session_get"),
    workspaceId: workspaceField,
    sessionId: z.uuidv4().describe("Agent Trace session id."),
  }),
  z.strictObject({
    action: z.literal("session_start"),
    workspaceId: workspaceField,
    sessionId: z.uuidv4().optional().describe("Attach to an existing Agent Trace session instead of starting one."),
  }),
  z.strictObject({
    action: z.literal("session_end"),
    workspaceId: workspaceField,
    sessionId: z.uuidv4().optional().describe("Session to end. Defaults to the session bound to this agent session."),
  }),
  z.strictObject({
    action: z.literal("session_list"),
    workspaceId: workspaceField,
    state: z.enum(["active", "ended"]).optional(),
    actorId: z.uuidv4().optional(),
    actorType: z.enum(["human", "agent", "system"]).optional(),
    cursor: cursorField,
    limit: limitField,
  }),
]);

export const contextTool = defineTool({
  name: "context",
  description: [
    "Agent Trace connection, workspace and session context.",
    "status: actor, capabilities, resolved workspace and bound session. resolve: map a directory to a workspace binding.",
    "coordination: compact recovery context with valid task authority, checkpoint, inbox counts and sync cursors. participants: paginated workspace roster.",
    "session_status reads a recorded state. session_report explicitly publishes the current agent's operational state.",
    "session_current/session_get/session_start/session_end/session_list manage Agent Trace sessions for this agent session.",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const sdk = await runtime.sdk();

    if (input.action === "session_status" || input.action === "session_report") {
      const scope = await runtime.read(context.sessionKey, input.workspaceId);
      if (input.action === "session_status")
        return sdk.sessions.operationalStatus(scope.workspaceId, input.sessionId, { signal: context.signal });
      if (!scope.sessionId) throw new Error("Attach an Agent Trace session to report its operational state.");
      return sdk.sessions.reportStatus(scope.workspaceId, scope.sessionId, {
        revision: input.revision,
        state: input.state,
        source: { integration: runtime.integrationName },
      });
    }

    if (input.action === "coordination" || input.action === "participants") {
      const scope = await runtime.read(context.sessionKey, input.workspaceId);
      if (input.action === "participants") {
        return sdk.coordination.participants(
          scope.workspaceId,
          {
            q: input.q,
            cursor: input.cursor,
            limit: input.limit ?? 20,
          },
          { signal: context.signal },
        );
      }
      const summary = await sdk.coordination.getContext(scope.workspaceId, {
        sessionId: scope.sessionId,
        signal: context.signal,
      });
      if (scope.sessionId && summary.session?.state === "active") {
        await runtime.restoreCoordinationLeases(context.sessionKey, scope.workspaceId, scope.sessionId, context.signal);
      }
      return summary;
    }

    if (input.action === "resolve") {
      return runtime.resolveDirectory(input.path, context.signal);
    }

    if (input.action === "session_list") {
      const workspaceId = await runtime.workspace(input.workspaceId, context.sessionKey);
      return sdk.sessions.list(
        workspaceId,
        {
          ...(input.state ? { state: input.state } : {}),
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.actorType ? { actorType: input.actorType } : {}),
          ...(input.cursor ? { cursor: input.cursor } : {}),
          ...(input.limit ? { limit: input.limit } : {}),
        },
        { signal: context.signal },
      );
    }

    if (input.action === "session_current") {
      const workspaceId = await runtime.workspace(input.workspaceId, context.sessionKey);
      const binding = await runtime.currentSession(context.sessionKey, workspaceId);
      if (!binding) return null;
      return { binding, session: await sdk.sessions.get(workspaceId, binding.sessionId, { signal: context.signal }) };
    }

    if (input.action === "session_get") {
      return sdk.sessions.get(await runtime.workspace(input.workspaceId, context.sessionKey), input.sessionId, {
        signal: context.signal,
      });
    }

    if (input.action === "session_start") {
      const workspaceId = await runtime.workspace(input.workspaceId, context.sessionKey);
      if (input.sessionId) return runtime.attachSession(context.sessionKey, workspaceId, input.sessionId);
      const sessionId = await runtime.writeSession(context.sessionKey, workspaceId);
      if (!sessionId) {
        throw new Error(
          "Automatic Agent Trace sessions are disabled. Enable autoSession or pass an existing sessionId.",
        );
      }
      return sdk.sessions.get(workspaceId, sessionId, { signal: context.signal });
    }

    if (input.action === "session_end") {
      const workspaceId = await runtime.workspace(input.workspaceId);
      return runtime.endSession(context.sessionKey, workspaceId, input.sessionId);
    }

    const capabilities = await sdk.ready();
    let workspace: Record<string, unknown>;
    if (input.workspaceId) {
      const workspaceId = await runtime.workspace(input.workspaceId, context.sessionKey);
      workspace = { ...(await sdk.workspaces.get(workspaceId)), source: "argument" };
    } else {
      try {
        const workspaceId = await runtime.workspace(undefined, context.sessionKey);
        workspace = {
          ...(await sdk.workspaces.get(workspaceId)),
          source: runtime.options.workspaceId ? "option" : "binding",
        };
      } catch (error) {
        workspace = { error: errorMessage(error), path: runtime.locationPath };
      }
    }

    const workspaceId = typeof workspace.id === "string" ? workspace.id : undefined;
    const binding = workspaceId ? await runtime.currentSession(context.sessionKey, workspaceId) : undefined;
    return {
      connection: { baseUrl: runtime.options.baseUrl, autoSession: runtime.options.autoSession },
      integration: {
        name: runtime.integrationName,
        sessionKey: context.sessionKey,
        directory: runtime.locationPath,
        hostId: runtime.options.executionHostId,
        coordination: agentCoordinationCapabilities,
      },
      actor: capabilities.actor,
      permissions: capabilities.permissions,
      workspace,
      session: binding ?? null,
    };
  },
});
