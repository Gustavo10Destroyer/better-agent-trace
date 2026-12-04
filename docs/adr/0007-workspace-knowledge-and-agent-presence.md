# Workspace knowledge and agent presence

## Status

Accepted in Phase 4.

## Decision

Store explicit timeline entries with their original actor, optional session and immutable creation sequence. Append a revision containing the content and effective editor on creation, edit, archival or restoration. The original agent and the local host can change the entry with an expected revision. Record changes and their workspace events in the same transaction.

Timeline and checkpoint lists span the workspace by default, including records from active and ended sessions and records without a session. A session limits a list only when selected explicitly. Load additional pages as users scroll and retain a keyboard-accessible pagination control.

Persist immutable checkpoints containing the work needed to resume a session. Use the committed workspace sequence to order creations, resolve the latest checkpoint and paginate. New revisions of external artifact metadata receive distinct IDs. A workspace, namespace, type, external ID and metadata version identify one artifact version.

Use workspace-scoped IDs for links to cards, timeline entries and artifacts. Store reference IDs in timeline revisions and checkpoints. Resolve display titles and archive status at read time. Treat the external ID and JSON metadata as opaque data. Card copies retain links to the same artifact versions.

Keep agent presence in memory by authenticated workspace WebSocket subscription. Send snapshots to subscribers that request presence. Presence frames have no durable sequence. REST remains authoritative for workspaces, sessions and records.

Play cursors for live agent events on the open board. Derive their targets from visible DOM elements. Serialize the bounded visual queue with at least 500 ms between starts. Use GSAP Flip on the existing board layout targets and keep the pointer overlay independent. Clear the queue on interruption and suppress replay animations after reconnecting. [GSAP Timeline](https://gsap.com/docs/v3/GSAP/Timeline/) · [GSAP Flip](https://gsap.com/docs/v3/Plugins/Flip/)

## Consequences

Archival preserves incoming links and earlier timeline revisions. Lookup returns current display names for authors and linked resources, while a snapshot retains its recorded content, author ID and reference IDs. Checkpoint or artifact updates are represented by creating a new checkpoint or artifact version.

Several sockets for one agent count as one presence in a workspace. A work session remains available across disconnections. Snapshots and committed events continue to converge with reduced motion, visual queue overflow, rapid navigation and reconnects.
