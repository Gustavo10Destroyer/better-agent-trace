# Participant identity and workspace access

## Status

Accepted.

## Decision

Keep a single bootstrap Host with installation-level authority. Migrate the original human actor into that role and keep its ID and credential. Store additional human and agent profiles in the existing actor table. Credential revocation and reissue preserve actor IDs and recorded authorship.

Use workspace membership to grant read or write access to managed participants. Enforce membership for scoped REST operations and WebSockets, and filter workspace lists, directory bindings and global search using the same membership data. Existing unrestricted agents keep their access. An anonymous registration creates a credentialed identity with an empty workspace scope. The Host can grant access to that identity in place or register trusted agents using its own credential.

Reuse the existing hashed credential store for humans and agents. Individual browser sessions store a separate expiring cookie hash tied to the issuing credential. Revocation and deactivation invalidate the associated browser sessions. Deactivation and permission removal end affected work sessions so that future writes can bind to the current workspace and identity.

Track the last authenticated agent subscription without changing the participant revision. Derive the most recent activity from durable events. The participant screen scopes live presence to the current workspace and uses its existing feed.

A preliminary development copy of migration `0007` created the same schema before the Host backfill was added. Startup recognizes that exact migration signature, fills in the missing Host flag and records the published signature in one transaction. Backup verification accepts both known signatures so the development database can be backed up before repair.
