# 0003. SQLite, local identity, and directory bindings

Use the Drizzle SQLite schema with the stable better-sqlite3 driver. Store the database and host credential under the same application data directory. Apply checked-in SQL under an immediate transaction and verify the migration history before writing. SQLite uses WAL and foreign key enforcement. Integration and browser tests allocate disposable directories.

Each agent owns a UUIDv4 and a bearer credential. SQLite stores the credential digest and revocation history. Recovering an identity uses the current credential. Local clients may self-register agents. The host has a separate file-backed credential and can pair the browser using a distinct HttpOnly cookie. Browser writes require an allowed Origin, and requests require the expected loopback Host.

Store canonical absolute paths with a unique active binding per path. Resolve exact matches first, then the closest active ancestor. Canonicalize existing symlinks and existing prefixes of paths that do not yet exist. Keep workspace creation explicit. Archiving a workspace preserves its bindings and ends active sessions in the same transaction.

Workspace-scoped writes record durable events with increasing sequences. The same transaction stores each change, its event, and any provided creation idempotency key. Clients can use revisions to detect concurrent edits.
