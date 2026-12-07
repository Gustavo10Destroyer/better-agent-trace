import type { ReservationResource } from "@agent-trace/contracts";
import { DomainError } from "./errors.js";

function pathKey(value: string, kind: "file" | "directory") {
  const path = value.replaceAll("\\", "/");
  const segments = path.split("/");
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path) || segments.includes("..")) {
    throw new DomainError(422, "RESOURCE_PATH_INVALID", "Resource paths must stay within the repository root.");
  }
  const normalized = segments.filter((segment) => segment !== "." && segment !== "").join("/");
  if (kind === "file" && (!normalized || path.endsWith("/"))) {
    throw new DomainError(422, "RESOURCE_FILE_INVALID", "An explicit relative file path is required.");
  }
  return normalized || ".";
}

export function normalizeReservationKey(resource: ReservationResource, pathCase: "sensitive" | "insensitive") {
  const path = resource.kind === "file" || resource.kind === "directory";
  let key = (path ? resource.key : resource.key.trim()).normalize("NFC");
  if (!key || [...key].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
    throw new DomainError(422, "RESOURCE_KEY_INVALID", "Use a printable resource identifier.");
  }
  if (resource.kind === "file" || resource.kind === "directory") {
    key = pathKey(key, resource.kind);
    if (pathCase === "insensitive") key = key.toLowerCase();
  }
  return { ...resource, key };
}

type PathResource = ReservationResource & { kind: "file" | "directory"; repositoryId: string };
function isPath(resource: ReservationResource): resource is PathResource {
  return resource.kind === "file" || resource.kind === "directory";
}

function contains(directory: PathResource, other: PathResource) {
  return directory.kind === "directory" && (directory.key === "." || other.key.startsWith(directory.key + "/"));
}

export function overlapsResource(first: ReservationResource, second: ReservationResource) {
  if (isPath(first) && isPath(second)) {
    return (
      first.repositoryId === second.repositoryId &&
      (first.key === second.key || contains(first, second) || contains(second, first))
    );
  }
  if (first.kind !== second.kind || first.key !== second.key) return false;
  if ("repositoryId" in first && "repositoryId" in second) return first.repositoryId === second.repositoryId;
  if ("hostId" in first || "hostId" in second) {
    return "hostId" in first && "hostId" in second && first.hostId === second.hostId;
  }
  return true;
}
