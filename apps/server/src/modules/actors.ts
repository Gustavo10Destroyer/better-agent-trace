import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { agentTokenSchema, hostTokenSchema } from "@agent-trace/contracts";
import type { Actor, EditActor, PageQuery, RegisterAgent } from "@agent-trace/contracts";
import type { AgentTraceDb, DbTransaction } from "../infra/database.js";
import { actors, agentCredentials } from "../infra/schema.js";
import { checkRevision, DomainError } from "./errors.js";
import { can } from "./permissions.js";
import { cursorPage } from "./pages.js";

function digest(token: string) {
  return createHash("sha256").update(token).digest();
}

function createAgentToken(tx: DbTransaction, actorId: string, createdAt: string) {
  const token = `at_agent_${randomBytes(32).toString("base64url")}`;
  tx.insert(agentCredentials)
    .values({
      id: randomUUID(),
      actorId,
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
        const host = tx.select({ id: actors.id }).from(actors).where(eq(actors.type, "human")).get();
        if (host) return host.id;

        const id = randomUUID();
        const now = new Date().toISOString();
        tx.insert(actors).values({ id, type: "human", name: "Host", createdAt: now, updatedAt: now }).run();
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

  authenticateBrowser(token: string | undefined) {
    const expected = this.browserCredential();
    if (!token || !/^[\w-]{43}$/.test(token) || !timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
      throw new DomainError(401, "UNAUTHORIZED", "Connect the browser to the local host.");
    }
    return this.host();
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
    if (token && agentTokenSchema.safeParse(token).success) {
      const match = this.db
        .select({ actor: actors })
        .from(agentCredentials)
        .innerJoin(actors, eq(agentCredentials.actorId, actors.id))
        .where(
          and(
            eq(agentCredentials.tokenHash, digest(token).toString("hex")),
            isNull(agentCredentials.revokedAt),
            eq(actors.type, "agent"),
          ),
        )
        .get();
      if (match) return match.actor;
    }
    throw new DomainError(401, "UNAUTHORIZED", "A valid local credential is required.");
  }

  register(input: RegisterAgent) {
    return this.db.transaction(
      (tx) => {
        const now = new Date().toISOString();
        const actor = tx
          .insert(actors)
          .values({
            id: randomUUID(),
            type: "agent",
            name: input.name,
            avatar: input.avatar ?? null,
            createdAt: now,
            updatedAt: now,
          })
          .returning()
          .get();
        return { actor, token: createAgentToken(tx, actor.id, now) };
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
        return { actor, token: createAgentToken(tx, actor.id, now) };
      },
      { behavior: "immediate" },
    );
  }
}
