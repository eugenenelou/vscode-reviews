import { execFileSync } from "node:child_process";
import { commitShowArgs, parseCommitShow, type CommitDiff } from "./core/patch";
import {
  findRebasedSha,
  parsePatchIds,
  reviewTagName,
  type PatchIdEntry,
} from "./core/cursor";

export type MarkResult =
  { kind: "detached" } | { kind: "marked"; tag: string; sha: string };

export type ResyncResult =
  | { kind: "detached" }
  | { kind: "noTag"; tag: string }
  | { kind: "upToDate"; tag: string }
  | { kind: "moved"; tag: string; from: string; to: string }
  | { kind: "notFound"; tag: string };

function git(cwd: string, args: string[], input?: string): string {
  return execFileSync("git", args, {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function succeeds(cwd: string, args: string[]): boolean {
  try {
    git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

export function currentBranch(cwd: string): string | undefined {
  const branch = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
  return branch === "HEAD" ? undefined : branch;
}

function resolveCommit(cwd: string, ref: string): string {
  return git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();
}

export function markReviewed(cwd: string, ref: string): MarkResult {
  const branch = currentBranch(cwd);
  if (!branch) {
    return { kind: "detached" };
  }
  const tag = reviewTagName(branch);
  const sha = resolveCommit(cwd, ref);
  git(cwd, ["tag", "-f", tag, sha]);
  return { kind: "marked", tag, sha };
}

/** Moves the branch's review tag onto the commit with the same patch-id when the tagged commit is no longer in HEAD's history. */
export function resyncCursor(cwd: string): ResyncResult {
  const branch = currentBranch(cwd);
  if (!branch) {
    return { kind: "detached" };
  }
  const tag = reviewTagName(branch);
  const tagRef = `refs/tags/${tag}`;
  if (!succeeds(cwd, ["rev-parse", "--verify", "--quiet", tagRef])) {
    return { kind: "noTag", tag };
  }
  if (succeeds(cwd, ["merge-base", "--is-ancestor", tagRef, "HEAD"])) {
    return { kind: "upToDate", tag };
  }
  const from = resolveCommit(cwd, tagRef);
  const [target] = parsePatchIds(
    git(cwd, ["patch-id", "--stable"], git(cwd, ["show", tagRef])),
  );
  const candidates = parsePatchIds(
    git(
      cwd,
      ["patch-id", "--stable"],
      git(cwd, ["log", "-p", "--no-merges", `${tagRef}..HEAD`]),
    ),
  );
  const to = target && findRebasedSha(target.patchId, candidates);
  if (!to) {
    return { kind: "notFound", tag };
  }
  git(cwd, ["tag", "-f", tag, to]);
  return { kind: "moved", tag, from, to };
}

/** The sha the branch's review tag points at, if any. */
export function cursorSha(cwd: string, branch: string): string | undefined {
  try {
    return git(cwd, [
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/tags/${reviewTagName(branch)}^{commit}`,
    ]).trim();
  } catch {
    return undefined;
  }
}

/** Commits since `base` (the last 200 when base left HEAD's history), oldest first, with patch-ids. */
export function branchHistory(cwd: string, base: string): PatchIdEntry[] {
  const range = succeeds(cwd, ["merge-base", "--is-ancestor", base, "HEAD"])
    ? [`${base}..HEAD`]
    : ["-n", "200", "HEAD"];
  return parsePatchIds(
    git(
      cwd,
      ["patch-id", "--stable"],
      git(cwd, ["log", "-p", "--no-merges", "--reverse", ...range]),
    ),
  );
}

export function commitDiff(cwd: string, sha: string): CommitDiff {
  return parseCommitShow(git(cwd, commitShowArgs(sha)));
}

/** A file's text at a revision; undefined when it isn't there. */
export function fileAtRevision(
  cwd: string,
  ref: string,
  path: string,
): string | undefined {
  try {
    return git(cwd, ["show", `${ref}:${path}`]);
  } catch {
    return undefined;
  }
}

/** A ref's full commit sha; undefined when it doesn't name a commit. */
export function commitShaOf(cwd: string, ref: string): string | undefined {
  try {
    return resolveCommit(cwd, ref);
  } catch {
    return undefined;
  }
}
