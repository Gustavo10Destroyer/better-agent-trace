# Workspace presence for agent plugins

## Status

Accepted.

## Decision

When a plugin resolves a workspace for a tool call, its shared SDK host runtime opens one authenticated workspace subscription per credential and workspace. Scoped reads can announce presence without creating a durable session. Reuse the typed client's WebSocket and start from the current workspace cursor. Subscription startup runs independently of tool execution and retries transient cursor failures.

Share the subscription across host sessions using that workspace. Release it when the last session ends or the plugin shuts down. A session that is closing can finish its in-flight calls before durable cleanup, while its presence connection is released immediately. The Codex adapter handles stdio closure and termination signals. The OpenCode adapter handles session deletion and plugin disposal.

The server continues to derive presence from authenticated agent sockets. A durable session records authorship and can remain active while the agent is disconnected.
