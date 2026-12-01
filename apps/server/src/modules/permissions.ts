import type { Actor, Capabilities, Permission } from "@agent-trace/contracts";
import { DomainError } from "./errors.js";

export function permissionsFor(actor: Actor): Capabilities["permissions"] {
  const host = actor.type === "human";
  return {
    manage: true,
    purge: host,
    moderate: host,
    rotateCredential: actor.type === "agent",
  };
}

export function capabilitiesFor(actor: Actor): Capabilities {
  return { actor, permissions: permissionsFor(actor) };
}

export function can(actor: Actor, permission: Permission) {
  return permissionsFor(actor)[permission];
}

export function requireHost(actor: Actor) {
  if (!can(actor, "purge")) {
    throw new DomainError(403, "HOST_REQUIRED", "Permanent deletion is reserved for the local host.");
  }
}
