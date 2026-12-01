import { Plugin } from "@opencode/plugin";
import { executeTool } from "./execute.js";
import { parsePluginOptions } from "./options.js";
import { AgentTraceRuntime } from "./runtime.js";
import { tools } from "./tools/index.js";

export default Plugin.define({
  id: "agent-trace",
  async setup(ctx) {
    const options = parsePluginOptions(ctx.options);
    const runtime = new AgentTraceRuntime(options, ctx.storage, options.workspacePath ?? ctx.location.directory);

    const registration = await ctx.tool.transform((editor) => {
      editor.namespace({
        name: options.namespace,
        description:
          "Agent Trace workspaces, Kanban, cards, checklists, comments, attachments, timeline, checkpoints, artifacts, templates, automations, search and session history.",
      });
      for (const tool of tools) {
        editor.add({
          name: tool.name,
          description: tool.description,
          input: tool.input,
          options: { namespace: options.namespace, codemode: true },
          execute: (input, call) =>
            executeTool(
              tool,
              input,
              {
                runtime,
                openCodeSessionId: call.sessionID,
                signal: call.signal,
                progress: (metadata) => call.progress(metadata),
              },
              options.baseUrl,
            ),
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
            await runtime.closeSessions(event.data.sessionID);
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
