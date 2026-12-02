import { z } from "zod";
import { agentOptionsSchema, withEnvironmentToken } from "@agent-trace/sdk";

export const pluginOptionsSchema = agentOptionsSchema.extend({
  namespace: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/)
    .default("agent_trace")
    .describe("Tool namespace registered in OpenCode."),
});

export type PluginOptions = z.infer<typeof pluginOptionsSchema>;

export function parsePluginOptions(options: Readonly<Record<string, unknown>>): PluginOptions {
  const parsed = pluginOptionsSchema.safeParse(options);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "options"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid Agent Trace plugin options: ${details}`);
  }
  return withEnvironmentToken(parsed.data);
}
