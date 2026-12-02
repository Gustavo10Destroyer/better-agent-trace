const TURN_METADATA_KEY = "x-codex-turn-metadata";

export interface CodexCallContext {
  sessionKey: string;
  workspacePaths: readonly string[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function string(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function workspacePaths(meta: Record<string, unknown> | undefined): string[] {
  const turn = record(meta?.[TURN_METADATA_KEY]);
  const workspaces = record(turn?.workspaces);
  if (!workspaces) return [];
  return Object.keys(workspaces).filter((path) => path.length > 0);
}

/**
 * Codex sends `threadId` and `sessionId` in the MCP request metadata, plus the
 * turn's Git workspaces under `x-codex-turn-metadata`. Prefer the thread so a
 * resumed Codex thread keeps the same Agent Trace session.
 */
export function codexCallContext(
  meta: unknown,
  fallbackSessionKey: string,
  env: NodeJS.ProcessEnv = process.env,
  overrideSessionKey?: string,
): CodexCallContext {
  const recordMeta = record(meta);
  const sessionKey =
    string(overrideSessionKey) ??
    string(env.AGENT_TRACE_SESSION_KEY) ??
    string(recordMeta?.threadId) ??
    string(recordMeta?.sessionId) ??
    string(env.CODEX_THREAD_ID) ??
    fallbackSessionKey;
  const paths = workspacePaths(recordMeta);
  const configured = string(env.AGENT_TRACE_WORKSPACE_PATH);
  return {
    sessionKey,
    workspacePaths: configured ? [configured] : paths,
  };
}
