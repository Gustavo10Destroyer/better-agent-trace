import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { agentOptionsSchema } from "@agent-trace/sdk";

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
  wake: z.boolean().default(false).describe("Wake a Codex thread when coordination activity needs it."),
  wakeAttention: z
    .enum(["addressed", "mentions", "all"])
    .default("addressed")
    .describe("Which inbox notifications wake the agent."),
  wakeCooldownMs: z.number().int().min(0).max(60_000).default(2_000),
  wakeRatePerMinute: z.number().int().min(1).max(120).default(12),
  wakeMaxDepth: z.number().int().min(0).max(10).default(2),
  codexBinary: z.string().min(1).default("codex").describe("Codex executable used for App Server or exec resume."),
  wakeTransport: z
    .enum(["auto", "app_server", "exec"])
    .default("auto")
    .describe("Wake transport: the shared App Server socket, `codex exec resume`, or automatic fallback."),
  appServerSocket: z
    .string()
    .min(1)
    .optional()
    .describe("Codex App Server control socket. Defaults to CODEX_HOME/app-server-control."),
});

export type CodexOptions = z.infer<typeof codexOptionsSchema>;

const falseValues = new Set(["0", "false", "no", "off"]);

function booleanValue(value: string | undefined): boolean | undefined {
  if (value === undefined || value === "") return undefined;
  return !falseValues.has(value.toLowerCase());
}

function numberValue(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  return Number(value);
}

/** Default credential file, kept outside the plugin cache and source tree. */
export function defaultTokenFile(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "agent-trace", "codex-token");
}

function resolveToken(options: CodexOptions, env: NodeJS.ProcessEnv): string | undefined {
  if (options.token) return options.token;
  if (env.AGENT_TRACE_TOKEN) return env.AGENT_TRACE_TOKEN;

  const explicit = env.AGENT_TRACE_TOKEN_FILE;
  const path = explicit ?? defaultTokenFile(env);
  if (!existsSync(path)) {
    if (explicit) throw new Error(`Agent Trace token file does not exist: ${path}`);
    return undefined;
  }

  let token: string;
  try {
    token = readFileSync(path, "utf8").trim();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read Agent Trace token file ${path}: ${message}`, { cause: error });
  }
  if (!token) throw new Error(`Agent Trace token file is empty: ${path}`);
  return token;
}

/** Reads the Codex plugin configuration from the environment injected by the host. */
export function parseCodexOptions(env: NodeJS.ProcessEnv = process.env): CodexOptions {
  const parsed = codexOptionsSchema.safeParse({
    baseUrl: env.AGENT_TRACE_URL,
    token: env.AGENT_TRACE_TOKEN,
    workspaceId: env.AGENT_TRACE_WORKSPACE_ID || undefined,
    workspacePath: env.AGENT_TRACE_WORKSPACE_PATH || undefined,
    executionHostId: env.AGENT_TRACE_EXECUTION_HOST_ID || undefined,
    autoSession: booleanValue(env.AGENT_TRACE_AUTO_SESSION),
    sessionKey: env.AGENT_TRACE_SESSION_KEY || undefined,
    sessionStoragePath: env.AGENT_TRACE_SESSION_STORAGE || undefined,
    wake: booleanValue(env.AGENT_TRACE_WAKE),
    wakeAttention: env.AGENT_TRACE_WAKE_ATTENTION || undefined,
    wakeCooldownMs: numberValue(env.AGENT_TRACE_WAKE_COOLDOWN_MS),
    wakeRatePerMinute: numberValue(env.AGENT_TRACE_WAKE_RATE_PER_MINUTE),
    wakeMaxDepth: numberValue(env.AGENT_TRACE_WAKE_MAX_DEPTH),
    codexBinary: env.AGENT_TRACE_CODEX_BIN || undefined,
    wakeTransport: env.AGENT_TRACE_CODEX_WAKE_TRANSPORT || undefined,
    appServerSocket: env.AGENT_TRACE_CODEX_APP_SERVER_SOCKET || undefined,
  });
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "options"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid Agent Trace Codex options: ${details}`);
  }
  const token = resolveToken(parsed.data, env);
  return token ? { ...parsed.data, token } : parsed.data;
}
