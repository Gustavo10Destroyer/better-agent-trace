import { z } from "zod";
import { agentOptionsSchema, withEnvironmentToken } from "@agent-trace/sdk";

export const pluginOptionsSchema = agentOptionsSchema.extend({
  namespace: z
    .string()
    .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/)
    .default("agent_trace")
    .describe("Tool namespace registered in OpenCode."),
  wake: z.boolean().default(false).describe("Wake an idle OpenCode session when coordination activity needs it."),
  wakeAttention: z
    .enum(["addressed", "mentions", "all"])
    .default("addressed")
    .describe("Which inbox notifications wake the agent."),
  wakeCooldownMs: z.number().int().min(0).max(60_000).default(2_000),
  wakeRatePerMinute: z.number().int().min(1).max(120).default(12),
  wakeMaxDepth: z.number().int().min(0).max(10).default(2),
});

export type PluginOptions = z.infer<typeof pluginOptionsSchema>;

export function parsePluginOptions(options: Readonly<Record<string, unknown>>): PluginOptions {
  const parsed = pluginOptionsSchema.safeParse({
    ...options,
    executionHostId: options.executionHostId ?? (process.env.AGENT_TRACE_EXECUTION_HOST_ID || undefined),
  });
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "options"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid Agent Trace plugin options: ${details}`);
  }
  return withEnvironmentToken(parsed.data);
}
