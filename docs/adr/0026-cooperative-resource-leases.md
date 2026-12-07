# Cooperative resource leases

## Decision

Register a repository once per workspace with an immutable ID, a short key and an explicit path case policy. Path reservations are relative to that repository, use NFC and slash-separated segments, and reject absolute paths and traversal. Directories cover their descendants by segment. Branches and modules use exact keys within the registered repository. Service, database and custom keys use the workspace or a specific execution host. Repository and host identity are independent of local checkout locations.

A reservation groups one or more normalized keys in one lease generation. Use a SQLite immediate transaction to compare active reservations and commit the complete batch with a durable event. Shared reservations coexist. Exclusive reservations block shared and exclusive overlap across execution sessions. Advisory overlap is visible during preview and never blocks acquisition. Preview is a snapshot and the write revalidates it. Independent sessions for the same actor arbitrate separately.

Agents acquire through an owned active session. Workspace editors can attach a reservation to a local operational task. Owners can renew or release by reservation ID; an administrative release requires Host identity and a reason. Expired or otherwise unauthorized leases immediately stop participating in arbitration. The collector writes expiration events and retains the reservation for history. Reservations express a cooperative agreement and do not change filesystem access.
