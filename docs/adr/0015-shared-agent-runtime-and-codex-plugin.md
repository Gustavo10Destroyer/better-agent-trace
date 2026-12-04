# Shared agent runtime and Codex plugin

## Status

Accepted for Phase 7.

## Decision

Keep the host-neutral agent domain in `@agent-trace/sdk` and treat every agent integration as a thin transport adapter. The SDK owns the eight tool definitions, their Zod schemas, session and workspace resolution, session lifecycle, the Agent Trace client connection, shared options, MCP instructions and domain error translation. `AgentTraceHostRuntime` maps a host session key and an ordered list of candidate directories to `AgentTraceRuntime` instances, retries an unbound workspace with the next candidate and releases presence on shutdown. Adapters decide when the host lifecycle ends a durable session. They parse host metadata, call the host runtime, and translate the result or error into the host's tool channel.

Ship the Codex integration as a local plugin with a stdio MCP server in `packages/codex-plugin`. The portable manifest is root `plugin.json` plus `mcp.json`; Codex-specific presentation lives in `extensions.com.openai`. A `.codex-plugin/plugin.json` overlay and root `.mcp.json` declare the `AGENT_TRACE_*` variables that Codex forwards to plugin MCP servers. This overlay is limited to environment forwarding because the portable Agent Plugins MCP schema has no `env_vars` equivalent; the server name must match the portable `mcp.json` entry.

Codex sends `_meta.threadId`, `_meta.sessionId` and `_meta["x-codex-turn-metadata"].workspaces` with each MCP tool call. Use the thread id as the stable session key, the turn's Git roots as workspace candidates, and fall back to `CODEX_THREAD_ID`, `AGENT_TRACE_SESSION_KEY`, `AGENT_TRACE_WORKSPACE_PATH` and the process directory when metadata is absent. Resolve the credential from `AGENT_TRACE_TOKEN`, then `AGENT_TRACE_TOKEN_FILE`, then the default `$XDG_CONFIG_HOME/agent-trace/codex-token`; keep the file outside the plugin cache and source tree. Persist session bindings in files under `PLUGIN_DATA/sessions`, with the user cache as a fallback. The MCP server ends observed sessions during shutdown; the OpenCode adapter continues to end them on `session.deleted`.

Pack `dist/mcp.js` with `esbuild` so the installed plugin does not depend on workspace `node_modules`. Keep the MCP server on the low-level `@modelcontextprotocol/sdk` `Server` API because the tools already have JSON Schema-compatible Zod input and the SDK handles execution.

## Consequences

The domain has one implementation and both plugins expose the same eight tools and behavior. A new tool or workspace rule lands in the SDK once and becomes available to both hosts. Codex gains automatic session and workspace binding from per-call metadata without a second configuration surface, while explicit `AGENT_TRACE_*` options remain available for unusual layouts.

The Codex overlay is a compatibility seam and must be revisited when Agent Plugins standardizes credential or environment forwarding. The SDK remains local-only: callers connect to loopback with a host or agent credential, and the server remains the source of truth for permissions, revisions and workspace scope.
