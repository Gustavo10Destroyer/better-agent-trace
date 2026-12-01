# Compact REST reads and stream recovery

## Status

Accepted for the API and synchronization section of the implementation plan.

## Decision

Expose a compact card projection with explicit expansions. Keep the complete card document and commands on the established details route. Read comments, metadata, assignments and checklist contents as separate scoped collections so clients can traverse them without loading a full card document. The list cursor follows immutable IDs, with rank and ID for ordered checklist items.

Expose the same committed event identifiers through WebSocket and REST. The workspace history collection reads metadata in descending sequence order. An explicit item read includes the event payload. Presence remains an ephemeral stream message.

Advance the client cursor after the synchronous event consumer returns. A consumer that throws may have partially applied a batch. Resynchronize via the registered REST callback and subscribe from the returned baseline before delivering further events.
