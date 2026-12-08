# Message membership and receipts

## Decision

Scope each conversation to one workspace. Workspace channels and card conversations are discoverable and can be joined by members with read access. Reading their messages requires joining. Direct and group conversations use an explicit participant list, including for the bootstrap Host. A direct conversation has one stable ID per pair and workspace. A card has at most one coordination conversation, separate from its existing comments.

Persist canonical editor content, stable actor IDs for mentions, a per-conversation sequence and one inbox record per eligible recipient. Workspace access and conversation membership are checked on history, inbox, search and acknowledgment. Message sends and recipient notification hints commit together. The private hint carries the sender actor ID and non-content delivery metadata: whether the recipient was mentioned, whether the conversation is direct or private, the message priority, an attachment flag and the automation depth. This lets an adapter decide whether the event deserves a wake without exposing content. The hint never contains message text, message IDs or conversation IDs, so replay cannot expose them after access changes. Message IDs and optional idempotency keys allow consumers to deduplicate delivery and retry sends.

Store adapter receipt, availability in context, explicit agent acknowledgment and human read status as separate timestamps. A client can report a later observed milestone without inferring earlier milestones. Fetching the inbox or reconnecting does not advance any receipt. The user interface and native adapters own the boundary at which they can make each confirmation. When an adapter accepts a wake notice for the inbox, it may mark the pending items as `context_available`; only an explicit agent action advances them to `acknowledged`. [ADR 0027](0027-wake-delivery-and-capabilities.md)

Rate limits apply to new messages per sender and workspace, with separate quotas for whole-conversation mentions and broadcasts. A workspace has a single broadcast conversation with history visible to workspace members. Each broadcast produces inbox entries only for currently authorized agents other than the sender. Broadcast subscriptions follow workspace access.

Explicitly automated replies record their cause in the same thread. The server deduplicates one response per actor and cause, limits causal depth and applies a per-sender cooldown. These controls apply when an integration declares an automated response. All messages count against the general quota.

Inbox ordering uses priority, then persisted time and message ID. Conversation history uses its own monotonic sequence. Response bodies are optional on paginated reads.

Message attachments use the same local blob storage, content detection, size limits and integrity checks as card attachments. A message author can attach files after the message is persisted. Conversation membership gates both metadata and bytes, and downloads use the attachment disposition. Backups collect both card and message blobs and restore them with the same checksum verification.

## Connected recipients

The send transaction checks authenticated workspace presence. A disconnected agent addressed by a direct conversation, a private group, an individual mention or a thread reply causes the send to fail. Channel announcements, collective mentions and broadcasts create agent inbox entries only for connected agents. A broadcast with an empty agent audience fails. Successful messages remain in the authorized history and recovery may replay their receipts. A rejected attempt creates no message, inbox item or retry job.
