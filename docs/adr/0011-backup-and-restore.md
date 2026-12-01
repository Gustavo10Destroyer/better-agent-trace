# Backup and restore

## Status

Accepted for Phase 6 hardening.

## Decision

Create backups as local directories through a command-line procedure. The command takes an online SQLite snapshot through the `better-sqlite3` backup API while the server keeps running, then copies only the immutable attachment blobs referenced by that snapshot. Attachment references resolve through `sourceAttachmentId`, include archived rows and share one blob per original.

A backup directory contains `agent-trace.sqlite`, `attachments/` and `manifest.json`. The manifest records the format version, creation time, migration state, file sizes, SHA-256 checksums, descriptions and attachment reference counts. The snapshot is switched to the standalone DELETE journal mode before hashing. Creation writes to a temporary sibling directory and renames it only after every file and the manifest are complete.

Verification checks the exact file set, sizes, checksums, SQLite integrity and foreign keys, migration history and attachment references. Restore verifies first, refuses an existing target, copies the database and referenced attachments into a temporary directory and renames it into place. The server applies pending migrations when the restored instance starts.

The backup excludes `host-token` and is not exposed through the HTTP API. The host credential belongs to the instance, not to the workspace data.

## Consequences

A backup can be created without stopping the server and represents one consistent database point in time. Unreferenced blob files are intentionally omitted; permanent deletion and garbage collection must keep the reference resolution in sync. A restore requires a new host credential and a browser reconnect. Backup directories contain workspace content, directory bindings and agent credential hashes, so they inherit the data directory's privacy requirements and stay outside version control. Backups from a newer migration history are rejected; older ones are upgraded when opened by the current server.
