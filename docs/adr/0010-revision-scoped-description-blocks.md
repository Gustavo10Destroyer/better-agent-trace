# Revision-scoped description blocks

## Status

Accepted for the Kanban and editor section of the implementation plan.

## Decision

Address a top-level block by its zero-based position in the canonical Tiptap document returned with the card revision. The existing details endpoint checks the revision before resolving the position. A stale client must reload and identify the block again before writing. This keeps stored documents compatible with existing editors and templates.

Accept one replacement block in Markdown or Tiptap. Validate the replacement and the assembled document through the same round-trip and URL checks used for whole-description writes. The assembled validation catches changes in Markdown structure caused by neighboring blocks. Save the canonical document and a durable event containing the block index in the same transaction.
