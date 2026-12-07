import { execFile } from "node:child_process";
import { basename } from "node:path";
import { promisify } from "node:util";
import { gitCommitSchema, gitCoordinationMetadataSchema } from "@agent-trace/contracts";
import type { GitCoordinationMetadata } from "@agent-trace/contracts";

const run = promisify(execFile);
const pathLimit = gitCoordinationMetadataSchema.shape.changedPaths;

interface GitCollectionOptions {
  baseCommit?: string | undefined;
  pullRequests?: string[];
}

function git(cwd: string, args: string[]) {
  return run("git", ["-c", "core.fsmonitor=false", ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
    maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
  }).then(({ stdout }) => stdout);
}

async function optionalGit(cwd: string, args: string[], noResult: number) {
  try {
    return (await git(cwd, args)).trimEnd();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === noResult) return null;
    throw error;
  }
}

function changedPaths(porcelain: string) {
  const entries = porcelain.split("\0");
  const paths = new Set<string>();
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    if (entry.length < 4) continue;
    paths.add(entry.slice(3));
    const state = entry.slice(0, 2);
    if (state.includes("R") || state.includes("C")) {
      const source = entries[++index];
      if (source) paths.add(source);
    }
  }
  const supported = [...paths]
    .filter(
      (path) =>
        pathLimit.element.safeParse(path).success &&
        [...path].every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127),
    )
    .sort();
  return { changedPaths: supported.slice(0, 500), pathsTruncated: paths.size > 500 || supported.length !== paths.size };
}

export async function collectGitContext(
  cwd: string,
  options: GitCollectionOptions = {},
): Promise<GitCoordinationMetadata> {
  const worktree = (await git(cwd, ["rev-parse", "--show-toplevel"])).replace(/\r?\n$/, "");
  const base = options.baseCommit ? gitCommitSchema.parse(options.baseCommit) : null;
  const [branch, head, status] = await Promise.all([
    optionalGit(worktree, ["symbolic-ref", "--quiet", "--short", "HEAD"], 1),
    optionalGit(worktree, ["rev-parse", "--verify", "--quiet", "HEAD"], 1),
    git(worktree, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
  ]);
  const produced = base && head ? await git(worktree, ["rev-list", "--max-count=50", `${base}..${head}`]) : "";
  return gitCoordinationMetadataSchema.parse({
    branch,
    head,
    worktree: basename(worktree) || "root",
    baseCommit: base,
    ...changedPaths(status),
    producedCommits: produced.trim().split("\n").filter(Boolean),
    pullRequests: options.pullRequests ?? [],
  });
}
