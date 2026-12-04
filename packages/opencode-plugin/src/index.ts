import { Plugin } from "@opencode/plugin";
import type { ToolContext } from "@opencode/plugin/promise/tool";
import { AgentTraceHostRuntime, toolNamespaceDescription, tools } from "@agent-trace/sdk";
import { z } from "zod";
import { toToolFailure } from "./errors.js";
import { parsePluginOptions } from "./options.js";
import { pluginVersion } from "./version.js";

async function conversationId(ctx: Plugin.Context, call: ToolContext) {
  let sessionID: string = call.sessionID;
  while (true) {
    const { parentID } = await ctx.session.get({ sessionID }, { signal: call.signal });
    if (!parentID) return sessionID;
    sessionID = parentID;
  }
}

export default Plugin.define({
  id: "agent-trace",
  async setup(ctx) {
    const options = parsePluginOptions(ctx.options);
    const host = new AgentTraceHostRuntime({
      options,
      storage: ctx.storage,
      integrationName: "OpenCode",
      locationPath: options.workspacePath ?? ctx.location.directory,
    });

    const registration = await ctx.tool.transform((editor) => {
      editor.namespace({
        name: options.namespace,
        description: `${toolNamespaceDescription} Use version to check the release loaded by OpenCode.`,
      });
      editor.add({
        name: "version",
        description: "Report the loaded Agent Trace plugin release and the OpenCode server version.",
        input: z.strictObject({}),
        options: { namespace: options.namespace, codemode: true },
        execute: async () => ({
          content: JSON.stringify({
            plugin: "@agent-trace/opencode-plugin",
            version: pluginVersion,
            openCodeVersion: ctx.app.version,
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
            try {
              return await host.execute(tool, input, {
                sessionKey: await conversationId(ctx, call),
                signal: call.signal,
                progress: (metadata) => call.progress(metadata),
              });
            } catch (error) {
              throw toToolFailure(error, options.baseUrl);
            }
          },
        });
      }
    });

    const controller = new AbortController();
    host.startLocationPresence();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["session.deleted"],
          signal: controller.signal,
        })) {
          await host.closeSession(event.data.sessionID).catch(() => {});
        }
      } catch {
        // The subscription ends when the plugin unloads or the server stops.
      }
    })();

    return async () => {
      controller.abort();
      await Promise.all([registration.dispose(), host.close({ endSessions: false })]);
    };
  },
});
