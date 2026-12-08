import { Plugin } from "@opencode/plugin";
import { agentCoordinationCapabilities, agentInstructions, AgentTraceHostRuntime, tools } from "@agent-trace/sdk";
import { z } from "zod";
import { toToolFailure } from "./errors.js";
import { parsePluginOptions } from "./options.js";
import { pluginVersion, supportsOpenCodeWake } from "./version.js";
import { OpenCodeWakeCoordinator } from "./wake.js";

async function conversationId(ctx: Plugin.Context, sessionID: string, signal?: AbortSignal) {
  const call = signal ? { sessionID, signal } : { sessionID };
  while (true) {
    const { parentID } = await ctx.session.get({ sessionID }, call);
    if (!parentID) return sessionID;
    sessionID = parentID;
  }
}

async function rootSession(ctx: Plugin.Context, sessionID: string, signal?: AbortSignal) {
  try {
    return await conversationId(ctx, sessionID, signal);
  } catch {
    return sessionID;
  }
}

export default Plugin.define({
  id: "agent-trace",
  async setup(ctx) {
    const options = parsePluginOptions(ctx.options);
    let wake: OpenCodeWakeCoordinator | undefined;
    const host = new AgentTraceHostRuntime({
      options,
      storage: ctx.storage,
      integrationName: "OpenCode",
      locationPath: options.workspacePath ?? ctx.location.directory,
      coordination: () =>
        agentCoordinationCapabilities({
          integration: { name: "OpenCode", version: ctx.app.version },
          wake: wake?.capabilities() ?? null,
        }),
    });
    if (options.wake && supportsOpenCodeWake(ctx.app.version)) {
      wake = new OpenCodeWakeCoordinator({
        appVersion: ctx.app.version,
        host,
        options,
        prompt: (input) => ctx.session.prompt(input as Parameters<typeof ctx.session.prompt>[0]),
      });
    }

    const registration = await ctx.tool.transform((editor) => {
      editor.namespace({
        name: options.namespace,
        description: agentInstructions,
      });
      editor.add({
        name: "version",
        description: "Report the loaded Agent Trace plugin release, the OpenCode server version and wake status.",
        input: z.strictObject({}),
        options: { namespace: options.namespace, codemode: true },
        execute: async () => ({
          content: JSON.stringify({
            plugin: "@agent-trace/opencode-plugin",
            version: pluginVersion,
            openCodeVersion: ctx.app.version,
            ...(wake ? { wake: wake.status() } : {}),
          }),
          metadata: { version: pluginVersion },
        }),
      });
      for (const tool of tools) {
        editor.add({
          name: tool.name,
          description: tool.description,
          input: tool.input,
          options: { namespace: options.namespace, codemode: true },
          execute: async (input, call) => {
            let sessionKey: string | undefined;
            try {
              sessionKey = await conversationId(ctx, call.sessionID, call.signal);
              wake?.touch(sessionKey);
              return await host.execute(tool, input, {
                sessionKey,
                signal: call.signal,
                progress: (metadata) => call.progress(metadata),
              });
            } catch (error) {
              throw toToolFailure(error, options.baseUrl);
            } finally {
              if (sessionKey) await wake?.learn(sessionKey);
            }
          },
        });
      }
    });

    const controller = new AbortController();
    const idle = wake
      ? await ctx.session
          .hook("experimental.idle", async ({ sessionID }) => {
            const root = await rootSession(ctx, sessionID, controller.signal);
            if (root === sessionID) wake?.setActive(root, false);
          })
          .catch(() => undefined)
      : undefined;
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: [
            "session.deleted",
            "session.execution.started",
            "session.execution.succeeded",
            "session.execution.failed",
            "session.execution.interrupted",
            "session.idle",
          ],
          signal: controller.signal,
        })) {
          switch (event.type) {
            case "session.deleted":
              wake?.forget(event.data.sessionID);
              await host.closeSession(event.data.sessionID).catch(() => {});
              break;
            case "session.execution.started": {
              const root = await rootSession(ctx, event.data.sessionID, controller.signal);
              wake?.setActive(root, true);
              break;
            }
            default: {
              const root = await rootSession(ctx, event.data.sessionID, controller.signal);
              if (root === event.data.sessionID) wake?.setActive(root, false);
            }
          }
        }
      } catch {
        // The subscription ends when the plugin unloads or the server stops.
      }
    })();

    return async () => {
      controller.abort();
      await wake?.stop();
      await idle?.dispose();
      await Promise.all([registration.dispose(), host.close({ endSessions: false })]);
    };
  },
});
