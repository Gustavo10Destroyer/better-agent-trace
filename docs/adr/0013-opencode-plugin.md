# OpenCode server plugin

## Status

Accepted for Phase 7. See [ADR 0015](0015-shared-agent-runtime-and-codex-plugin.md) for the later extraction of the tools and runtime into `@agent-trace/sdk`.

## Decision

Ship the first agent integration as a server-only plugin for OpenCode 2.x in `packages/opencode-plugin`. The plugin depends on `@opencode/plugin` 2.x and `@agent-trace/sdk`, registers tools through `ctx.tool.transform`, and keeps no TUI or GUI part. The initial target is OpenCode 2.4.x.

Bundle the Agent Trace SDK with the compiled OpenCode entrypoint so a local reload loads one coherent release. Resolve `@opencode/plugin` through the host so the OpenCode runtime owns its plugin API.

Expose the domain in eight tools with the `agent_trace` namespace: `context`, `workspace`, `board`, `list`, `card`, `knowledge`, `template` and `automation`. Each tool accepts a discriminated `action` validated by a public Zod schema before execution, and every tool is available to Code Mode. The `card` and `knowledge` groups cover the long tail of card content, checklists, comments, dependencies, attachments, timeline revisions, checkpoints, artifacts, search and durable events; `card command` accepts any raw contract command as an escape hatch. New SDK capabilities must be added to the matching tool instead of creating a parallel HTTP path.

Resolve the workspace from an explicit `workspaceId`, the `workspaceId` option, or the Agent Trace binding for the project directory. Start Agent Trace sessions lazily on the first write and bind them by root OpenCode conversation and workspace. Subagents inherit the root conversation through OpenCode's session parents. Persist bindings in OpenCode storage and reuse them after plugin reload or server restart. Reads never open sessions. Unloading the plugin releases presence while deleting a conversation ends its bound work sessions. Recreate a manually ended session on the next write. Session attribution records authorship and work history across the workspace.

Use a Host or agent credential exactly as the server defines it. The plugin never bypasses capabilities, never exposes permanent deletion, and translates API failures into `Tool.Error` with status, code and recovery guidance. Connection and credential errors are actionable because the server may start after OpenCode.

## Consequences

Agents get the same typed domain as the SDK without a separate MCP server. Tool schemas are the validation boundary for models and Code Mode; the tests execute through the same `executeTool` path and validate defaults and error translation. The plugin stays local-only, keeps credentials out of the repository, and requires `AGENT_TRACE_TOKEN` in the OpenCode process environment unless the token is supplied in options. Every write creates or reuses an Agent Trace session, so the workspace history remains the source of truth for what an agent did.
