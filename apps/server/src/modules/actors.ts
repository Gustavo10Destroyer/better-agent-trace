import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";
import { agentTokenSchema, hostTokenSchema, humanTokenSchema } from "@agent-trace/contracts";
import type { Actor, EditActor, PageQuery, RegisterAgent } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, agentCredentials, browserSessions } from "../infra/schema.js";
import { checkRevision, DomainError } from "./errors.js";
import { can } from "./permissions.js";
import { cursorPage } from "./pages.js";

function digest(token: string) {
  return createHash("sha256").update(token).digest();
}

export function issueActorToken(tx: DbTransaction, actor: Pick<Actor, "id" | "type">, createdAt: string) {
  const token = `at_${actor.type === "human" ? "user" : "agent"}_${randomBytes(32).toString("base64url")}`;
  tx.insert(agentCredentials)
    .values({
      id: randomUUID(),
      actorId: actor.id,
      tokenHash: digest(token).toString("hex"),
      createdAt,
    })
    .run();
  return token;
}

export class Actors {
  readonly #hostHash: Buffer;
  readonly #hostId: string;

  constructor(
    private readonly db: AgentTraceDb,
    hostToken: string,
  ) {
    this.#hostHash = digest(hostTokenSchema.parse(hostToken));
    this.#hostId = db.transaction(
      (tx) => {
        const host = tx.select({ id: actors.id }).from(actors).where(eq(actors.isHost, true)).get();
        if (host) return host.id;

        const id = randomUUID();
        const now = new Date().toISOString();
        tx.insert(actors)
          .values({ id, type: "human", isHost: true, name: "Host", createdAt: now, updatedAt: now })
          .run();
        return id;
      },
      { behavior: "immediate" },
    );
  }

  authenticateHost(token: string) {
    if (!hostTokenSchema.safeParse(token).success || !timingSafeEqual(digest(token), this.#hostHash)) {
      throw new DomainError(401, "UNAUTHORIZED", "Invalid local credential.");
    }
    return this.host();
  }

  browserCredential() {
    return createHmac("sha256", this.#hostHash).update("agent-trace/browser/v1").digest("base64url");
  }

  #hostSessionHash(token: string) {
    return createHmac("sha256", this.#hostHash).update("agent-trace/host-session/v1").update(token).digest("hex");
  }

  authenticateBrowser(token: string | undefined, publicRequest = false) {
    if (token && /^[\w-]{43}$/.test(token)) {
      if (!publicRequest && timingSafeEqual(Buffer.from(token), Buffer.from(this.browserCredential())))
        return this.host();
      const login = this.db
        .select({ actor: actors })
        .from(browserSessions)
        .leftJoin(agentCredentials, eq(browserSessions.credentialId, agentCredentials.id))
        .leftJoin(actors, eq(agentCredentials.actorId, actors.id))
        .where(
          and(
            gt(browserSessions.expiresAt, new Date().toISOString()),
            or(
              publicRequest
                ? and(isNull(browserSessions.credentialId), eq(browserSessions.tokenHash, this.#hostSessionHash(token)))
                : undefined,
              and(
                eq(browserSessions.tokenHash, digest(token).toString("hex")),
                isNull(agentCredentials.revokedAt),
                isNotNull(actors.id),
                isNull(actors.deactivatedAt),
              ),
            ),
          ),
        )
        .get();
      if (login) return login.actor ?? this.host();
    }
    throw new DomainError(401, "UNAUTHORIZED", "Connect the browser with a valid local credential.");
  }

  signIn(token: string, publicRequest = false) {
    const host = token.startsWith("at_host_") ? this.authenticateHost(token) : undefined;
    if (host && !publicRequest) return { actor: host, cookie: this.browserCredential() };
    const credential = host ? { actor: host, id: null } : this.#credential(token, "human");
    const cookie = randomBytes(32).toString("base64url");
    const now = new Date();
    const maxAge = 7 * 24 * 60 * 60;
    this.db.transaction((tx) => {
      tx.delete(browserSessions).where(lte(browserSessions.expiresAt, now.toISOString())).run();
      tx.insert(browserSessions)
        .values({
          tokenHash: host ? this.#hostSessionHash(cookie) : digest(cookie).toString("hex"),
          credentialId: credential.id,
          expiresAt: new Date(now.getTime() + maxAge * 1_000).toISOString(),
        })
        .run();
      tx.update(actors).set({ lastConnectedAt: now.toISOString() }).where(eq(actors.id, credential.actor.id)).run();
    });
    return { actor: credential.actor, cookie, maxAge };
  }

  signOut(cookie: string | undefined) {
    if (cookie)
      this.db
        .delete(browserSessions)
        .where(
          or(
            eq(browserSessions.tokenHash, digest(cookie).toString("hex")),
            eq(browserSessions.tokenHash, this.#hostSessionHash(cookie)),
          ),
        )
        .run();
  }

  private host() {
    return this.get(this.#hostId);
  }

  get(actorId: string) {
    const actor = this.db.select().from(actors).where(eq(actors.id, actorId)).get();
    if (!actor) throw new DomainError(404, "ACTOR_NOT_FOUND", "Actor not found.");
    return actor;
  }

  list({ cursor, limit = 50 }: PageQuery) {
    const rows = this.db
      .select()
      .from(actors)
      .where(cursor ? gt(actors.id, cursor) : undefined)
      .orderBy(asc(actors.id))
      .limit(limit + 1)
      .all();
    return cursorPage(rows, limit);
  }

  authenticate(token: string | undefined): Actor {
    if (token?.startsWith("at_host_")) return this.authenticateHost(token);
    return this.#credential(token, token?.startsWith("at_user_") ? "human" : "agent").actor;
  }

  #credential(token: string | undefined, type: "human" | "agent") {
    if (token && (type === "human" ? humanTokenSchema : agentTokenSchema).safeParse(token).success) {
      const match = this.db
        .select({ actor: actors, id: agentCredentials.id })
        .from(agentCredentials)
        .innerJoin(actors, eq(agentCredentials.actorId, actors.id))
        .where(
          and(
            eq(agentCredentials.tokenHash, digest(token).toString("hex")),
            isNull(agentCredentials.revokedAt),
            eq(actors.type, type),
            isNull(actors.deactivatedAt),
          ),
        )
        .get();
      if (match) return match;
    }
    throw new DomainError(401, "UNAUTHORIZED", "A valid local credential is required.");
  }

  register(input: RegisterAgent, unrestricted = false) {
    return this.db.transaction(
      (tx) => {
        const now = new Date().toISOString();
        const actor = tx
          .insert(actors)
          .values({
            id: randomUUID(),
            type: "agent",
            limitedToWorkspaces: !unrestricted,
            name: input.name,
            avatar: input.avatar ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
          .get();
        return { actor, token: issueActorToken(tx, actor, now) };
      },
      { behavior: "immediate" },
    );
  }

  edit(actor: Actor, input: EditActor) {
    return this.db.transaction(
      (tx) => {
        const current = tx.select().from(actors).where(eq(actors.id, actor.id)).get()!;
        checkRevision(current, input.revision);
        return tx
          .update(actors)
          .set({
            name: input.name,
            avatar: input.avatar,
            updatedAt: new Date().toISOString(),
            revision: current.revision + 1,
          })
          .where(eq(actors.id, actor.id))
          .returning()
          .get();
      },
      { behavior: "immediate" },
    );
  }

  rotateCredential(bearer: string) {
    return this.db.transaction(
      (tx) => {
        const actor = this.authenticate(bearer);
        if (!can(actor, "rotateCredential")) {
          throw new DomainError(403, "AGENT_REQUIRED", "This action requires an agent credential.");
        }

        const now = new Date().toISOString();
        tx.update(agentCredentials)
          .set({ revokedAt: now, revokedBy: actor.id })
          .where(and(eq(agentCredentials.actorId, actor.id), isNull(agentCredentials.revokedAt)))
          .run();
        return { actor, token: issueActorToken(tx, actor, now) };
      },
      { behavior: "immediate" },
    );
  }
}
