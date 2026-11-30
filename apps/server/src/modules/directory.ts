import { realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, parse } from "node:path";
import { DomainError } from "./errors.js";

const windows = process.platform === "win32";

export function normalizeDirectory(path: string) {
  const root = parse(path).root;
  if (
    !isAbsolute(path) ||
    path.includes("\0") ||
    (windows && (root === "\\" || root === "/" || /^[/\\]{2}[?.][/\\]/.test(root)))
  ) {
    throw new DomainError(400, "INVALID_DIRECTORY", "Use an absolute directory path on this machine.");
  }

  // Try the original path first so the system resolves existing symlinks before '..'.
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
      if (suffix.length === 0) prefix = resolve(path);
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

export function* directoryAncestors(path: string) {
  let current = path;
  for (;;) {
    yield current;
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}
