import { randomUUID } from "node:crypto";
import { actorSchema } from "@agent-trace/contracts";
import { and, eq } from "drizzle-orm";
import type { DbTransaction } from "../infra/database.js";
import { actors } from "../infra/schema.js";

export function systemActor(tx: DbTransaction, name: string, at: string) {
  const current = tx
    .select()
    .from(actors)
    .where(and(eq(actors.type, "system"), eq(actors.name, name)))
    .get();
  return actorSchema.parse(
    current ??
      tx
        .insert(actors)
        .values({
          id: randomUUID(),
          type: "system",
          name,
          createdAt: at,
          updatedAt: at,
        })
        .returning()
        .get(),
  );
}
