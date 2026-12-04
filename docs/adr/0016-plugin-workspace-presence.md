# Workspace presence for agent plugins

## Status

Accepted.

## Decision

The shared SDK host runtime opens one authenticated workspace subscription per credential and workspace. OpenCode opens presence for its configured or directory-bound workspace at plugin setup and retries while the Agent Trace service is unavailable. Tool calls can add presence in other workspaces for the duration of the host conversation. Reuse the typed client's WebSocket and start from the current workspace cursor. Presence needs no durable session or model request.

Share the subscription across host sessions using that workspace. Release it when the last subscriber leaves or the plugin shuts down. A session that is closing can finish its in-flight calls before durable cleanup. The Codex adapter handles stdio closure and termination signals. OpenCode releases the conversation's subscriptions on deletion and the location's subscription on plugin disposal.

The server continues to derive presence from authenticated agent sockets. A durable session records authorship and can remain active while the agent is disconnected.
