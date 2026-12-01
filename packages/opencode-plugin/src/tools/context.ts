import { z } from "zod";
import { errorMessage, defineTool, limitField, cursorField, workspaceField } from "./shared.js";

const input = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("status"),
    workspaceId: workspaceField,
  }),
  z.strictObject({
    action: z.literal("resolve"),
    path: z.string().min(1).optional().describe("Directory to resolve. Defaults to the OpenCode project directory."),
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
    sessionId: z
      .uuidv4()
      .optional()
      .describe("Session to end. Defaults to the session bound to this OpenCode session."),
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
    "session_current/session_get/session_start/session_end/session_list manage Agent Trace sessions for this OpenCode session.",
  ].join(" "),
  input,
  async run(input, context) {
    const runtime = context.runtime;
    const sdk = await runtime.sdk();

    if (input.action === "resolve") {
      return sdk.workspaces.resolve(input.path ?? runtime.locationPath);
    }

    if (input.action === "session_list") {
      const workspaceId = await runtime.workspace(input.workspaceId);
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
      const workspaceId = await runtime.workspace(input.workspaceId);
      const binding = await runtime.currentSession(context.openCodeSessionId, workspaceId);
      if (!binding) return null;
      return { binding, session: await sdk.sessions.get(workspaceId, binding.sessionId, { signal: context.signal }) };
    }

    if (input.action === "session_get") {
      return sdk.sessions.get(await runtime.workspace(input.workspaceId), input.sessionId, {
        signal: context.signal,
      });
    }

    if (input.action === "session_start") {
      const workspaceId = await runtime.workspace(input.workspaceId);
      const sessionId = await runtime.writeSession(context.openCodeSessionId, workspaceId, input.sessionId);
      if (!sessionId) {
        throw new Error(
          "Automatic Agent Trace sessions are disabled. Enable autoSession or pass an existing sessionId.",
        );
      }
      return sdk.sessions.get(workspaceId, sessionId, { signal: context.signal });
    }

    if (input.action === "session_end") {
      const workspaceId = await runtime.workspace(input.workspaceId);
      return runtime.endSession(context.openCodeSessionId, workspaceId, input.sessionId);
    }

    const capabilities = await sdk.ready();
    let workspace: Record<string, unknown>;
    if (input.workspaceId) {
      workspace = { ...(await sdk.workspaces.get(input.workspaceId)), source: "argument" };
    } else {
      try {
        const workspaceId = await runtime.workspace();
        workspace = {
          ...(await sdk.workspaces.get(workspaceId)),
          source: runtime.options.workspaceId ? "option" : "binding",
        };
      } catch (error) {
        workspace = { error: errorMessage(error), path: runtime.locationPath };
      }
    }

    const workspaceId = typeof workspace.id === "string" ? workspace.id : undefined;
    const binding = workspaceId ? await runtime.currentSession(context.openCodeSessionId, workspaceId) : undefined;
    return {
      connection: { baseUrl: runtime.options.baseUrl, autoSession: runtime.options.autoSession },
      opencode: { sessionId: context.openCodeSessionId, directory: runtime.locationPath },
      actor: capabilities.actor,
      permissions: capabilities.permissions,
      workspace,
      session: binding ?? null,
    };
  },
});
