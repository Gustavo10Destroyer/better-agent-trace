# Automation SDK and host-only capabilities

## Status

Accepted for Phase 7.

## Decision

Publish the platform domain to agents through `@agent-trace/sdk`, a typed library built on the existing HTTP client. The SDK is not a CLI, an MCP server or a tool adapter: plugins own that translation layer. It exposes one namespace per resource and composable scopes from workspace to board, list and card. Every readable resource is also writable through the same surface, so agents can inspect workspaces, Kanban snapshots, card details, catalogs, timeline revisions, checkpoints, artifacts, templates, automations, history, search results and live workspace events before acting on them.

Collections expose a single page and an async iterator. Mutations accept an optional idempotency key and an optional session id; a session-bound scope applies the session header automatically. Workspace watching yields durable events and optional presence frames as an async iterable and stops cleanly through an abort signal.

Resolve author permissions on the server in one place, `apps/server/src/modules/permissions.ts`, and publish the result at `GET /api/v1/capabilities`. The host is the actor with `type === "human"`. Agents may manage workspaces, archive resources and act on their own content, but cannot permanently delete resources, moderate other authors, or rotate the host credential. Permanent deletion endpoints do not exist yet; future destructive operations must call `requireHost` before touching data. The SDK exposes `capabilities`, `can`, `require` and `refreshCapabilities` so callers can fail before issuing a forbidden request, while the server remains the source of truth.

## Consequences

The SDK tracks the REST contract instead of duplicating domain logic. A new resource becomes automatable by adding its contract, route, client method and SDK namespace in the same change. The capabilities endpoint gives plugins and user interfaces the same authorization view, and the single permission module keeps host-only behavior consistent as destructive operations are added. The SDK stays local-only like the API: callers must connect to loopback and carry a host or agent credential. Workspace events are eventually consistent with snapshots, so an agent that needs a guaranteed read should use the REST endpoints first and the stream as a change signal.
