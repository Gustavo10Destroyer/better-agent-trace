import { z } from "zod";

/**
 * Connection options shared by every agent integration. Host-specific settings
 * such as tool namespaces or session keys stay in the adapter.
 */
export const agentOptionsSchema = z.object({
  baseUrl: z
    .url()
    .default(process.env.AGENT_TRACE_URL ?? "http://127.0.0.1:4310")
    .describe("Agent Trace API origin."),
  token: z.string().min(1).optional().describe("Host or agent credential. Falls back to AGENT_TRACE_TOKEN."),
  workspaceId: z.uuidv4().optional().describe("Workspace used when no explicit workspaceId is supplied."),
  workspacePath: z
    .string()
    .min(1)
    .optional()
    .describe("Directory resolved through Agent Trace bindings. Defaults to the host project directory."),
  executionHostId: z.uuidv4().optional().describe("Authorized execution host to use for bindings and sessions."),
  autoSession: z
    .boolean()
    .default(true)
    .describe("Start an Agent Trace session for writes and bind it to the host agent session."),
});

export type AgentOptions = z.infer<typeof agentOptionsSchema>;

/** Applies the AGENT_TRACE_TOKEN fallback without mutating the parsed options. */
export function withEnvironmentToken<T extends { token?: string | undefined }>(options: T): T {
  if (options.token) return options;
  const token = process.env.AGENT_TRACE_TOKEN;
  return token ? { ...options, token } : options;
}
