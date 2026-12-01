# Templates, bulk changes, search and board automation

## Status

Accepted in Phase 5.

## Snapshots and copies

Capture active cards and boards as versioned snapshots. A template retains the captured content when its source changes. The materializer creates new resource IDs, maps catalog entries and dependencies and reuses immutable attachment bytes. It also relocates links to a card's own attachments inside its canonical description. Artifact references continue to point to the same version in the workspace.

Board and list duplicates retain card completion and checklist progress. Templates start the new cards and checklists open. A list copy preserves dependencies on active cards elsewhere on the same board. Board copies keep dependencies inside the copied board. Applying a card template to another board carries its catalog definitions and omits dependencies on the original board.

Board copies and templates include valid rules with internal list, label and field IDs remapped. Rules in the new board start paused and have an independent execution history. A rule with unavailable source references is omitted from a new snapshot.

## Bulk actions and search

Resolve every card and expected revision before applying a bulk action. Execute the established card commands and the summary audit event in one immediate SQLite transaction. A repeat with the same idempotency key returns the recorded response.

Search current SQLite projections with explicit workspace, board and archive filters. Canonical ProseMirror documents yield searchable text that joins inline formatting runs. An exact title precedes a title or ID match, followed by body matches. A score and immutable ID form the page cursor. Search results carry the scope required to open the destination.

## Automation

A board rule declares a trigger, a conjunction of zero or more conditions and an ordered list of actions. The worker reads committed events after the rule cursor in bounded batches. Conditions use the card state at execution time. Date rules evaluate due dates against the UTC calendar. Editing or enabling an event rule starts observation from the current sequence.

Record execution, cursor progress and durable events in the same transaction. A rule run uses a savepoint so all its actions roll back together when a domain validation fails. Successful, skipped and failed outcomes have an auditable result. The unique key covers a rule, card and source event or due date.

Automation uses a local system identity with no login credential. Its events are visible to ordinary clients and excluded from rule triggers. Rules process in creation order with ID as the tiebreaker. This keeps rules independent and prevents both self-triggering and cycles between rules.
