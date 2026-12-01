# Card activity and shared attachment bytes

## Status

Accepted in Phase 3.5.

## Decision

Read card activity from committed workspace events, scoped by card and workspace and ordered by the durable sequence. Expose actor names, action types and timestamps through a paginated endpoint. The projection excludes event payloads and shares the existing WebSocket invalidation.

Create a card duplicate in the same SQLite transaction as its active labels, fields, checklist content, outgoing relationships, attachment records and creation event. The copy starts open and has independent identifiers. Comments and the original history belong to the original card. Attachment rows keep independent archival state and may refer directly to the original immutable bytes. A copied image cover references the copied attachment record.

## Consequences

The activity view includes prior operations on existing cards without a backfill. A copied attachment opens and downloads through the new card path, even if its original attachment record has been archived. The first upload owns the blob and later copies reference that original owner. Permanent deletion and garbage collection must account for those references before removing an attachment owner or its bytes.
