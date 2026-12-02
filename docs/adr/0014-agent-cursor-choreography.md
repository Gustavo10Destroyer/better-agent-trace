# Agent cursor choreography

## Status

Accepted for Phase 7.

## Decision

Let the active agent cursor controller claim agent-authored kanban events from `WorkspaceFeed`. The feed no longer refreshes the kanban snapshot as soon as the event arrives; the controller applies the update when the matching gesture ends. Each claimed event is projected onto the cached snapshot locally instead of refetching after every gesture. Projection advances `snapshot.sequence` and applies the server payload, so a burst of mutations can animate one event at a time while the server keeps publishing. The controller performs one canonical refetch after the queue drains, when it releases the board to the server snapshot again.

Choreograph moves and completions with GSAP. Before measuring a gesture, wait until the target's bounding box is stable across frames, so entrance, Flip, or scroll adjustments cannot shift the click point. A move goes to the exact center of the card, clicks, clones the card, hides the original, drags the clone with the pointer to the insertion point, releases, and only then projects the move. A completion goes to the exact center of `.card-completion`, clicks, and then projects the completion. The cursor SVG has its tip at `0 0`, so its transform position is the click point rather than an approximate icon offset. Layout Flip is not triggered for a move that already carried the card with the cursor.

Render the actor avatar in the cursor label and tint the cursor from the avatar when its pixels are readable. When the image cannot be sampled, derive a stable hue from the actor ID; when the actor has no avatar, show the bot fallback. Reduced motion skips the choreography and refreshes immediately.

## Consequences

Remote agent mutations stay legible and do not teleport before the pointer reaches them, even when several mutations arrive in a burst without pauses. Interrupting a gesture, including hiding the cursor, changing board, scrolling or reducing motion, must release any claimed refresh so the board still converges. Events that cannot be represented locally, such as a list restore, fall back to fetching the canonical snapshot. Automated browser coverage verifies that the destination card does not exist before the drop, that creations stay absent while the cursor approaches, and that the drag origin and completion click point match the live card and control center at gesture time.
