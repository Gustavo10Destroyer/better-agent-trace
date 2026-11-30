# Agent Trace 2.0

## Architecture

- Keep the app a local modular monolith. Put transport, domain rules, and persistence behind separate module boundaries as each feature needs them.
- Keep public Zod schemas in `packages/contracts`. The web app and other consumers use the typed client in `packages/client`. Keep ORM entities inside the server.
- Use the old implementation solely as a behavior reference. Build features in working vertical slices. Keep native plugins and RE:Trace integration for a later stage.

## Invariants

- Use immutable UUIDv4 resource IDs and UTC timestamps. Store external references and directory paths as metadata or bindings. Validate authorship and workspace scope on the server.
- Bind the service to loopback by default. Keep credentials and sensitive content out of source control and logs.
- Keep mutations and durable events in the same database transaction. Publish events after commit and keep workspace sequences monotonic. Use REST as the source of truth for snapshots.
- Validate revisions before writing, use explicit ordering, and preserve recoverable resources with archival. Apply batch operations atomically.
- Use versioned structured editor content as the canonical representation. Validate Markdown imports and export fidelity before saving. Keep animation independent of persistence.

## Commands and completion

- Use Node 24 and the pinned pnpm version. Install with `pnpm install --frozen-lockfile`.
- Develop with `pnpm dev`. Run `pnpm build` and then `pnpm start` for the compiled app.
- Run `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, and `pnpm test:e2e` before finishing a feature. See the README for Chromium setup.
- Check the feature through its normal entry point and add tests for new behavior and regressions. Use real infrastructure for integration coverage as it becomes available.
- Record consequential decisions in `docs/adr`. Use atomic Conventional Commits in English.
