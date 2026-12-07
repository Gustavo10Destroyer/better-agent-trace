# Remote origin and browser sessions

## Decision

Keep Fastify on loopback. A deployment can opt into an HTTPS origin through a reverse proxy on the same machine. Match the request Host against the configured public origin, require a loopback peer and an explicit forwarded HTTPS marker, and check browser origins against the address being served. The proxy must overwrite the forwarded protocol header and forward WebSocket upgrades. The service uses the raw peer address for this decision.

Issue an expiring, random browser session for bootstrap Host access over HTTPS. Store only a token hash bound to the bootstrap Host credential. Logout removes the session and clears the Secure, HttpOnly, SameSite cookie. Existing deterministic Host cookies are accepted only on the loopback origin. Participant browser sessions retain their credential binding and revocation checks. Migration 0010 preserves those sessions.

## Verification

Tests cover denied hosts, wrong origins, non-loopback forwarded headers, Secure cookies, migration, and logout. A local smoke with a real TLS terminator covers HTTPS REST and authenticated WSS replay. Two-machine deployment validation is part of C7.
