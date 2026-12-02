import { Plugin } from "@opencode/plugin";
import { AgentTraceHostRuntime, toolNamespaceDescription, tools } from "@agent-trace/sdk";
import { toToolFailure } from "./errors.js";
import { parsePluginOptions } from "./options.js";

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
        description: toolNamespaceDescription,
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
                sessionKey: call.sessionID,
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
    if (options.autoSession) {
      void (async () => {
        try {
          for await (const event of ctx.event.subscribe({
            types: ["session.deleted"],
            signal: controller.signal,
          })) {
            await host.closeSession(event.data.sessionID);
          }
        } catch {
          // The subscription ends when the plugin unloads or the server stops.
        }
      })();
    }

    return async () => {
      controller.abort();
      await registration.dispose();
    };
  },
});
