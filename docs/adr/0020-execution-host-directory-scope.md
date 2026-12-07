# Execution host directory scope

## Decision

An execution host has a stable UUID independent of the bootstrap Host identity. Only the bootstrap Host can register a remote host or grant and revoke a participant's access to it. Workspace membership still authorizes the workspace itself. Remote binding reads and writes require both applicable authorities. The grant records attribution to an authorized host, while the reported working directory remains client metadata.

Migration 0009 creates one local execution host and copies all legacy bindings to it with their original IDs, paths, revisions, and timestamps. A caller that omits `hostId` resolves paths only on the local execution host. That flow still uses the server filesystem for symlinks. The platform of the local host follows the server.

Remote host registration records the path syntax, either POSIX or Windows. The server normalizes a remote path lexically without reading that path on its own filesystem. The shared adapter resolves an existing directory's symlinks on the executing machine. Keep path uniqueness and ancestor matching inside the host, with an active binding unique by host and canonical path.

An explicit host association on a session is checked on creation. Earlier sessions retain a null host because their execution machine was unspecified. Revoking access ends active sessions for that participant on that machine and records the closures in the existing workspace event stream. Historical session attribution and the participant's workspace access remain available.
