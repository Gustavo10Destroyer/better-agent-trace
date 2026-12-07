# Task lease authority

## Decision

Keep the Kanban card as the work identity. Store operational metadata in a one-to-one extension and each task lease in its own row. The lease UUID is the generation, bound to an authenticated participant and their active workspace session. Keep one open generation per card with a partial unique index. Time and session validity determine authority immediately, ahead of background cleanup.

Claim validates the operational revision, assignment, dependencies, and participant concurrency inside an immediate SQLite transaction. Renewals validate generation, actor, session, and deadline and can be batched atomically. Lease cleanup records the closure with the attempted work's history. A claim can close an expired generation in its own transaction. Archive operations close scoped leases before writing the archive change.

An expired claimed or in-progress task projects as available and preserves its progress and checkpoint. A reported block or wait needs an explicit reopening when its holder no longer has a valid lease. Board position and Kanban completion remain independent. A card marked as blocking another requires operational completion if the prerequisite has task metadata, or Kanban completion otherwise.

SDK clients can track claimed leases for batched renewal using server-relative deadlines and bounded retry. An offline or resumed agent verifies authority through the server before it continues.

Delegation leaves the current lease active until the named recipient accepts. Acceptance ends the previous generation and creates the recipient's generation in one transaction. A contributor can attach evidence or report progress against that generation while the lease holder retains exclusive authority. Review ends the execution lease. A designated reviewer can approve the result or return the task to the requesting participant when they still have edit access.
