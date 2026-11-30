import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { DbTransaction } from "../infra/database.js";
import { creationRequests } from "../infra/schema.js";
import { DomainError } from "./errors.js";

export function createOnce<T>(
  tx: DbTransaction,
  { actorId, scope, key, input }: { actorId: string; scope: string; key: string | undefined; input: unknown },
  parse: (value: unknown) => T,
  write: () => T,
) {
  if (!key) return write();

  const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const stored = tx
    .select()
    .from(creationRequests)
    .where(and(eq(creationRequests.actorId, actorId), eq(creationRequests.scope, scope), eq(creationRequests.key, key)))
    .get();
  if (stored) {
    if (stored.fingerprint !== fingerprint) {
      throw new DomainError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key was used with a different request.");
    }
    return parse(stored.body);
  }

  const body = write();
  tx.insert(creationRequests).values({ actorId, scope, key, fingerprint, body }).run();
  return body;
}
