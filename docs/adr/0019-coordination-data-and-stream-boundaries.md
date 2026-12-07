# Coordination data and stream boundaries

Status: proposed in C0. Review changes during C1–C4 against the existing contracts and migration tests.

## Operational work

Add operational metadata keyed by the existing card UUID. Keep visual order and Kanban completion in the Kanban domain. The operational projection joins the title, board, checklist, dependencies, and attachments from their existing sources. Checkpoints and evidence reference the same card.

A task can have a durable assignee and one active operational lease. Claim, handoff, and reservation acquisition validate and commit under an SQLite immediate transaction. A new grant has a new generation. An expired or superseded generation cannot renew or authorize further operational writes. Expiry retains progress, assignee history, evidence, and checkpoints. Record lifecycle changes alongside the corresponding durable event. The resource domain applies the same expiry semantics to cooperative reservations.

## Host identity

Give execution hosts stable internal IDs distinct from the bootstrap Host account. An authorized actor resolves a binding against its execution host and path. Migrate legacy paths to a local execution host to preserve existing clients. Git repository identities are workspace metadata and stay stable across checkouts and worktrees.

## Visibility and synchronization

Use the existing contiguous workspace sequence for events visible to all workspace members. Use a separate authorized cursor for events offered to an individual recipient, including private conversation and inbox updates. A send transaction persists the message, recipients, and applicable stream entries together. REST remains the snapshot authority. WebSocket subscriptions authenticate the caller and recheck membership when publishing. Shared history, search, timeline, and automation continue consuming their established event boundaries.

Store adapter receipt, context availability, and explicit acknowledgement as distinct recipient evidence. The SDK owns reconnection and lease maintenance. A platform hook can only advance delivery when its execution establishes the corresponding evidence.
