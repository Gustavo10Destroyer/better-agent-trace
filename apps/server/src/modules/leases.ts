import { randomUUID } from "node:crypto";
import { DomainError } from "./errors.js";

export function issueLease(actorId: string, at: Date, durationMs: number) {
  return {
    id: randomUUID(),
    actorId,
    acquiredAt: at.toISOString(),
    expiresAt: leaseDeadline(at, durationMs),
  };
}

export function leaseDeadline(at: Date, durationMs: number, previous?: string) {
  const expiresAt = new Date(at.getTime() + durationMs).toISOString();
  return previous && previous > expiresAt ? previous : expiresAt;
}

export function leaseUnavailable() {
  return new DomainError(409, "LEASE_UNAVAILABLE", "The lease expired or no longer grants you authority.");
}
