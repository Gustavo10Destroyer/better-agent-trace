# 0001. Local runtime and shared contracts

Use Node 24, pnpm workspaces, and strict TypeScript. Keep the React/Vite UI and Fastify server in separate applications. Shared implementation packages expose source files for development and compiled modules for the build.

Use versioned REST under `/api/v1`, Zod for runtime contracts, and generated OpenAPI for route documentation. Keep failures in one error envelope with a request ID. Bind the server to IPv4 loopback by default. Vite proxies API calls during development, and Fastify serves the compiled UI from the same origin for local use.

Use UUIDv4 for resource IDs because the runtime provides a generator. Keep external IDs as metadata. The first version of the event envelope includes per-workspace sequence numbers and UTC timestamps. When persistence and WebSocket delivery arrive, commit each event with its mutation and send it after commit. Preserve the REST snapshot as the starting point for replay.
