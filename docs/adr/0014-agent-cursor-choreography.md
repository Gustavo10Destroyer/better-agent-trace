# Agent cursor choreography

## Status

Accepted for Phase 7.

## Decision

Let the active agent cursor controller claim agent-authored kanban events from `WorkspaceFeed`. The feed no longer refreshes the kanban snapshot as soon as the event arrives; the controller applies the update when the matching gesture ends. This keeps the board on the previous revision while the cursor approaches the source control, so the visible action and the data change describe the same moment.

Choreograph moves and completions with GSAP. A move goes to the exact center of the card, clicks, clones the card, hides the original, drags the clone with the pointer to the insertion point, releases, and only then refreshes the snapshot. A completion goes to the exact center of `.card-completion`, clicks, and then refreshes. The cursor SVG has its tip at `0 0`, so its transform position is the click point rather than an approximate icon offset. Layout Flip is not triggered for a move that already carried the card with the cursor.

Render the actor avatar in the cursor label and tint the cursor from the avatar when its pixels are readable. When the image cannot be sampled, derive a stable hue from the actor ID; when the actor has no avatar, show the bot fallback. Reduced motion skips the choreography and refreshes immediately.

## Consequences

Remote agent mutations stay legible and do not teleport before the pointer reaches them. Interrupting a gesture, including hiding the cursor, changing board, scrolling or reducing motion, must release any claimed refresh so the board still converges. Automated browser coverage verifies that the destination card does not exist before the drop and that the completion click point matches the control center.
