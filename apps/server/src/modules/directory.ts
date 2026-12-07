import { realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, parse, posix, win32 } from "node:path";
import type { ExecutionPlatform } from "@agent-trace/contracts";
import { DomainError } from "./errors.js";

const windows = process.platform === "win32";
export const nativeExecutionPlatform: ExecutionPlatform = windows ? "win32" : "posix";

export function normalizeDirectory(path: string) {
  const root = parse(path).root;
  if (
    !isAbsolute(path) ||
    path.includes("\0") ||
    (windows && (root === "\\" || root === "/" || /^[/\\]{2}[?.][/\\]/.test(root)))
  ) {
    throw new DomainError(400, "INVALID_DIRECTORY", "Use an absolute directory path on this machine.");
  }

  // Keep original prefixes so the system resolves symlinks before '..'.
  let prefix = path;
  const suffix: string[] = [];
  for (;;) {
    try {
      const existing = realpathSync.native(prefix);
      if (!statSync(existing).isDirectory()) {
        throw new DomainError(400, "INVALID_DIRECTORY", "The path must refer to a directory.");
      }
      const normalized = resolve(existing, ...suffix);
      return windows ? normalized.toLowerCase() : normalized;
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        throw new DomainError(400, "INVALID_DIRECTORY", "The path could not be read as a directory.");
      }
      const parent = dirname(prefix);
      if (parent === prefix) {
        const normalized = join(prefix, ...suffix);
        return windows ? normalized.toLowerCase() : normalized;
      }
      suffix.unshift(basename(prefix));
      prefix = parent;
    }
  }
}

export function normalizeRemoteDirectory(path: string, platform: ExecutionPlatform) {
  const syntax = platform === "win32" ? win32 : posix;
  const root = syntax.parse(path).root;
  const invalidWindows =
    platform === "win32" &&
    (!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/?.][^\\/]*[\\/][^\\/]+[\\/]?)$/i.test(root) ||
      // eslint-disable-next-line no-control-regex -- Windows names cannot contain ASCII control characters.
      /[<>:"|?*\x00-\x1f]/.test(path.slice(root.length)));
  if (!syntax.isAbsolute(path) || path.includes("\0") || invalidWindows) {
    throw new DomainError(400, "INVALID_DIRECTORY", "Use an absolute directory path on the execution host.");
  }
  const normalized = syntax.resolve(path);
  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function* directoryAncestors(path: string, platform = nativeExecutionPlatform) {
  const syntax = platform === "win32" ? win32 : posix;
  let current = path;
  for (;;) {
    yield current;
    const parent = syntax.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}
