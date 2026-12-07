# Coordination event audiences

## Decision

Keep the existing contiguous workspace sequence for events visible to all members. Add a durable sequence per workspace and recipient for private notifications. The WebSocket accepts a private cursor only for the authenticated actor, and REST provides the same scoped replay. Read both high-water marks and any requested page in one SQLite read transaction.

A write stores a private notification in the same transaction as the change it describes. Feed items contain a small reference and change metadata. Content belongs to its domain and is fetched through the current access policy. Workspace history, agent history, and existing consumers continue reading the public sequence.

Each feed preserves order and deduplicates by event ID and sequence. The opt-in stream reports readiness for both cursors and uses specific reset frames for cursors ahead of the server. SDK consumers can recover private changes with incremental sync and reconcile the underlying resource after a reset.
