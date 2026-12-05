# Cross-workspace agent history

## Decision

Read agent activity from the existing durable event log. The cross-workspace list applies the caller's workspace read permissions and includes archived workspaces. Selecting a workspace applies the same access check as its existing history endpoint. Only events attributed to agents appear, including events without a work session and events from deactivated agents.

Sort by occurrence time, workspace ID, and workspace sequence, in descending order. The event ID is a cursor for that ordering and is resolved within the caller's current scope. Index the ordering in SQLite. List responses carry event headers and names, using the recorded title when available. The existing workspace event endpoint supplies the payload when a user expands a row.

Expose the same history in the workspace Agents page and in Participants. Both start with all visible workspaces. Historical data includes recorded mutations and session events. API reads and transient presence signals are outside the durable event log.
