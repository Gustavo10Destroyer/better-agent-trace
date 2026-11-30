# 0004. Kanban order and event replay

Store board, list, and card identity in one typed hierarchy with a workspace foreign key and a composite parent foreign key. Each collection has an indexed order by positive integer rank and ID. Insert between neighboring ranks and rebalance the collection within the same write transaction when a gap is exhausted. Rebalance changes internal ranks while keeping the public order and revisions of unaffected items.

Moves carry the item's revision and a destination anchor. A card can move to another active list in its current board. A stale revision, stale source list, or missing anchor returns a conflict. Archive preserves descendants and restore appends the item to the active collection. Completion is independent of a card's list.

A REST snapshot reads the active board summaries, the selected board, its lists and cards, and the workspace's event sequence in one SQLite read transaction. The WebSocket sends committed rows in sequence order from that watermark. Reading committed storage also covers writes from a second process with the same database. Replay is batched, reconnects resume by sequence, and a gap requests a fresh snapshot. The web client refreshes its REST cache after receiving changes.

WebSocket subscriptions reuse loopback Host and Origin validation. Browser cookies require an allowed Origin on upgrade. Native clients can provide their credential in the first subscription message. The server limits frame sizes and uses a heartbeat to detect dead connections. [Fastify WebSocket documentation](https://github.com/fastify/fastify-websocket)
