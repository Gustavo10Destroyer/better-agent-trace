# Cooperative resource leases

## Decision

Register a repository once per workspace with an immutable ID, a short key and an explicit path case policy. Path reservations are relative to that repository, use NFC and slash-separated segments, and reject absolute paths and traversal. Directories cover their descendants by segment. Branches and modules use exact keys within the registered repository. Service, database and custom keys use the workspace or a specific execution host. Repository and host identity are independent of local checkout locations.

A reservation groups one or more normalized keys in one lease generation. Use a SQLite immediate transaction to compare active reservations and commit the complete batch with a durable event. Shared reservations coexist. Exclusive reservations block shared and exclusive overlap across execution sessions. Advisory overlap is visible during preview and never blocks acquisition. Preview is a snapshot and the write revalidates it. Independent sessions for the same actor arbitrate separately.

Agents acquire through an owned active session. Workspace editors can attach a reservation to a local operational task. Owners can renew or release by reservation ID; an administrative release requires Host identity and a reason. Expired or otherwise unauthorized leases immediately stop participating in arbitration. The collector writes expiration events and retains the reservation for history. Reservations express a cooperative agreement and do not change filesystem access.

An acquisition rejected by an overlapping exclusive or shared reservation leaves the entire requested bundle ungranted. The same arbitration transaction can record one private conflict notification per requester and reservation within a minute. A participant can also send a private access request to the holder of an active reservation. The holder records an approval or a decline. An approval documents agreement to coordinate the handoff. The resource becomes available according to the original reservation when it is released or expires, and the requester makes a separate atomic acquisition.

Agents can submit versioned Git metadata for their own sessions through the SDK. The local collector uses read-only Git commands and sends the worktree name, branch, commits, changed paths and explicitly supplied pull-request URLs. Each workspace compares normalized paths between active reports and reservations associated with the same repository.
