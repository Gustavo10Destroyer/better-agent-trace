import { z } from "zod";
import { agentOptionsSchema, withEnvironmentToken } from "@agent-trace/sdk";

export const codexOptionsSchema = agentOptionsSchema.extend({
  sessionKey: z
    .string()
    .min(1)
    .optional()
    .describe("Stable session key used when Codex does not send thread metadata."),
  sessionStoragePath: z
    .string()
    .min(1)
    .optional()
    .describe("Directory that stores Agent Trace session bindings across MCP restarts."),
});

export type CodexOptions = z.infer<typeof codexOptionsSchema>;

const falseValues = new Set(["0", "false", "no", "off"]);

function booleanValue(value: string | undefined): boolean | undefined {
  if (value === undefined || value === "") return undefined;
  return !falseValues.has(value.toLowerCase());
}

/** Reads the Codex plugin configuration from the environment injected by the host. */
export function parseCodexOptions(env: NodeJS.ProcessEnv = process.env): CodexOptions {
  const parsed = codexOptionsSchema.safeParse({
    baseUrl: env.AGENT_TRACE_URL,
    token: env.AGENT_TRACE_TOKEN,
    workspaceId: env.AGENT_TRACE_WORKSPACE_ID || undefined,
    workspacePath: env.AGENT_TRACE_WORKSPACE_PATH || undefined,
    autoSession: booleanValue(env.AGENT_TRACE_AUTO_SESSION),
    sessionKey: env.AGENT_TRACE_SESSION_KEY || undefined,
    sessionStoragePath: env.AGENT_TRACE_SESSION_STORAGE || undefined,
  });
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "options"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid Agent Trace Codex options: ${details}`);
  }
  return withEnvironmentToken(parsed.data);
}
