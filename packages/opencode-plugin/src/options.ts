import { z } from "zod";

export const pluginOptionsSchema = z.object({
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
    .describe("Directory resolved through Agent Trace bindings. Defaults to the OpenCode location."),
  autoSession: z
    .boolean()
    .default(true)
    .describe("Start an Agent Trace session for writes and bind it to the OpenCode session."),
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
  const token = parsed.data.token ?? process.env.AGENT_TRACE_TOKEN;
  return token ? { ...parsed.data, token } : parsed.data;
}
