# Workspace presence and operational status

## Decision

Project workspace presence from authenticated sockets. The v2 snapshot groups humans and agents by actor UUID, deduplicates connection contexts, and adds host and session metadata when the subscription is authorized for it. The legacy agents-only frame stays available. Revalidate credentials, workspace membership, host grants, and active session ownership before sending updates.

Store explicit operational status reports in the workspace event log with per-session revisions. The active session status is the latest qualifying report. This lets clients recover status after a reconnect and keeps authorship derived from the credential. A socket connecting or disconnecting carries no operational state. An ended session has no current status; its reports remain in history.
