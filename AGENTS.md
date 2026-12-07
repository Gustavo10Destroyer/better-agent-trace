# Agent Trace 2.0

## Architecture

- Keep the app a local modular monolith. Put transport, domain rules, and persistence behind separate module boundaries as each feature needs them.
- Keep public Zod schemas in `packages/contracts`. The web app and other consumers use the typed client in `packages/client`. Keep ORM entities inside the server.
- Use the old implementation solely as a behavior reference. Build features in working vertical slices. Extend the existing native plugins in their assigned phases. Keep RE:Trace integration for a later stage.

## Invariants

- Use immutable UUIDv4 resource IDs and UTC timestamps. Store external references and directory paths as metadata or bindings. Validate authorship and workspace scope on the server.
- Bind the service to loopback by default. Keep credentials and sensitive content out of source control and logs.
- Reserve participant administration and host capabilities for the bootstrap Host identity. Enforce workspace membership and permissions in REST, cross-workspace queries, and realtime subscriptions. Preserve actor IDs when credentials change.
- Derive connectivity from authenticated sockets and activity from recorded events. Represent operational activity only when an integration supplies an explicit state.
- Keep mutations and durable events in the same database transaction. Publish events after commit and keep workspace sequences monotonic. Use REST as the source of truth for snapshots.
- Validate revisions before writing, use explicit ordering, and preserve recoverable resources with archival. Apply batch operations atomically.
- Use versioned structured editor content as the canonical representation. Validate Markdown imports and export fidelity before saving. Keep animation independent of persistence.

## UI and UX

- Use the Agent Trace design system in `docs/ui/design-system.md`. Reuse the tokens and primitives in `apps/web/src/ui` across workspaces, cards, timeline, agents, checkpoints, and automations.
- Apply this design system to every new or changed interface. Build palettes from semantic tokens, support light, dark, and system appearance, and check both color schemes before approval. Apply the stored appearance at the document root before rendering.
- Surface primary actions close to their content. Prefer direct editing and accessible contextual menus or popovers for secondary actions. Keep related controls in the same view and preserve existing behavior when reorganizing a flow.
- Keep cards dense and legible. Open the complete document on the first interaction and keep status and properties within reach. Add controls only when they convey information, allow an action, or give necessary feedback.
- Use Lucide icons with accessible names and tooltips for icon-only buttons. Keep keyboard navigation, visible focus, Escape behavior, and sufficient contrast across states and viewport sizes.
- Keep rich text and Markdown edits lossless for supported content. Preserve the local draft on failure and require an explicit choice when another description revision conflicts.
- Keep motion brief and interruptible. Respect reduced motion, assign dnd-kit and GSAP Flip separate transform targets, and keep persistence independent of animation.
- Before approving UI changes, inspect the running app in Chromium with representative sparse and dense data. Check desktop and narrow viewports, keyboard and pointer interactions, and capture the main changed flows.

## Commands and completion

- Use Node 24 and the pinned pnpm version. Install with `pnpm install --frozen-lockfile`.
- Develop with `pnpm dev`. Run `pnpm build` and then `pnpm start` for the compiled app.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, and `pnpm test:e2e` before finishing a feature. See the README for Chromium setup.
- Check the feature through its normal entry point and add tests for new behavior and regressions. Use real infrastructure for integration coverage as it becomes available.
- Record consequential decisions in `docs/adr`. Use atomic Conventional Commits in English.

## Coordination Hub

- Use [COORDINATION_PLAN.md](COORDINATION_PLAN.md) for phase scope and [PROGRESS.md](PROGRESS.md) for the latest checkpoint and verification. The approved C0 prototype is the visual reference for C5.
- Keep the card as the source of truth for work. Operational state, cooperation, and lease authority are independent of visual Kanban placement. Keep the durable work record when responsibility expires or transfers. Validate actor, workspace, session, generation, and server deadline for lease-authorized writes.
- Bind a remote working path to an authorized execution host and internal workspace ID. Treat Git metadata and reservations as cooperative coordination signals.
- Keep workspace-wide and audience-restricted event cursors separate. Enforce conversation access across messages, inbox, blobs, search, history, and replay. Record adapter receipt, context availability, and explicit agent acknowledgement separately.
- Keep inbox notifications free of message content and conversation IDs. Re-check conversation membership and workspace access at the resource boundary, including for the bootstrap Host.
- Require an authenticated workspace connection when addressing an agent. Never enqueue a new message for an offline agent. Retain messages accepted while recipients were connected.
- Compare resource paths against the registered repository identity and its case policy. Treat resource leases as cooperative and revalidate them after a session interruption.
- Keep coordination tools, session recovery, presence, reconnection, and lease maintenance in the SDK. Adapt the host's transport, storage, and lifecycle signals in each plugin. Confirm platform-specific delivery and recovery in the real integration before claiming support.
