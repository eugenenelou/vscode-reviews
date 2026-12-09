import {
  fileKey,
  TIERS,
  type Guide,
  type GuideCommit,
  type GuideFile,
  type Tier,
} from "./guide";
import {
  fileLines,
  seenKeys,
  type FileLines,
  type FileState,
  lineKey,
} from "./marks";
import {
  changedLines,
  sliceDiff,
  snippetChanges,
  type CommitDiff,
  type Snippet,
} from "./patch";
import type { StoryRef, StoryStop } from "./story";
import type { ReviewComment } from "./types";

/** A guide commit's diff; undefined when git can't read it. */
export type DiffOf = (commit: GuideCommit) => CommitDiff | undefined;

export function commitFileLines(
  commit: GuideCommit,
  path: string,
  diff: CommitDiff | undefined,
): FileLines {
  return fileLines(
    fileKey(commit, { path }),
    changedLines(diff?.files.get(path)),
  );
}

export interface RefView {
  ref: StoryRef;
  commit: GuideCommit;
  /** The guide file's path (the new one, when the ref names a rename's old path). */
  path: string;
  /** Undefined when the commit's diff couldn't be read. */
  snippet: Snippet | undefined;
  file: FileLines;
  /** Keys of the changed lines the snippet shows. */
  keys: string[];
}

export function refView(guide: Guide, ref: StoryRef, diffOf: DiffOf): RefView {
  const commit = guide.commits.find((c) => c.sha === ref.sha)!;
  const diff = diffOf(commit);
  const fileDiff = diff?.files.get(ref.path);
  const path =
    commit.files.find((f) => fileDiff && diff?.files.get(f.path) === fileDiff)
      ?.path ??
    fileDiff?.path ??
    ref.path;
  const snippet = diff ? sliceDiff(fileDiff, ref.startLine, ref.endLine) : undefined;
  const file = commitFileLines(commit, path, diff);
  return {
    ref,
    commit,
    path,
    snippet,
    file,
    keys: snippet
      ? snippetChanges(snippet).map((l) => lineKey(file.fileKey, l))
      : [],
  };
}

/** The changed lines a stop's snippets show, grouped by file. */
export function stopLines(
  refs: RefView[],
): { file: FileLines; keys: string[] }[] {
  const byFile = new Map<string, { file: FileLines; keys: Set<string> }>();
  for (const ref of refs) {
    const group = byFile.get(ref.file.fileKey) ?? {
      file: ref.file,
      keys: new Set<string>(),
    };
    ref.keys.forEach((k) => group.keys.add(k));
    byFile.set(ref.file.fileKey, group);
  }
  return [...byFile.values()]
    .filter((g) => g.keys.size)
    .map((g) => ({ file: g.file, keys: [...g.keys] }));
}

/** Undefined when the stop shows no changed line. */
export function stopState(
  marks: ReadonlySet<string>,
  groups: { file: FileLines; keys: string[] }[],
): FileState | undefined {
  const total = groups.reduce((n, g) => n + g.keys.length, 0);
  if (!total) {
    return undefined;
  }
  const seen = groups.reduce((n, g) => {
    const seenOfFile = seenKeys(marks, g.file);
    return n + g.keys.filter((k) => seenOfFile.has(k)).length;
  }, 0);
  return seen === 0 ? "none" : seen === total ? "full" : "partial";
}

/** Each commit's files no stop shows, commits without such files left out. */
export function supportFiles(
  guide: Guide,
  views: RefView[],
): { commit: GuideCommit; files: GuideFile[] }[] {
  const shown = new Set(views.map((v) => `${v.commit.sha}:${v.path}`));
  return guide.commits
    .map((commit) => ({
      commit,
      files: commit.files.filter((f) => !shown.has(`${commit.sha}:${f.path}`)),
    }))
    .filter((c) => c.files.length);
}

export interface StopView {
  stop: StoryStop;
  refs: RefView[];
}

/** Every stop of the story with its refs, in page order. */
export function stopViews(guide: Guide, diffOf: DiffOf): StopView[] {
  return (guide.story?.chapters ?? []).flatMap((c) =>
    c.stops.map((stop) => ({
      stop,
      refs: stop.code.map((r) => refView(guide, r, diffOf)),
    })),
  );
}

/** The tiers whose files a story must show when no other list is given. */
export const DEFAULT_REQUIRED_TIERS: readonly Tier[] = ["critical"];

/**
 * The known tiers a settings value lists, in `TIERS` order; a non-array value
 * gives the default, an empty array none.
 */
export function requiredTiers(value: unknown): readonly Tier[] {
  if (!Array.isArray(value)) {
    return DEFAULT_REQUIRED_TIERS;
  }
  return TIERS.filter((tier) => value.includes(tier));
}

/**
 * What the story gets wrong against git: a ref whose file isn't in its
 * commit's diff, a range with no changed line, a file of a required tier no
 * stop shows.
 */
export function storyWarnings(
  guide: Guide,
  diffOf: DiffOf,
  requiredTiers: readonly Tier[],
): string[] {
  const warnings: string[] = [];
  const views = stopViews(guide, diffOf);
  for (const { stop, refs } of views) {
    for (const view of refs) {
      const ref = view.ref;
      const short = ref.sha.slice(0, 7);
      const where = `stop "${stop.title}"`;
      if (!view.snippet) {
        warnings.push(`${where}: could not read the diff of ${short}`);
      } else if (view.snippet.kind === "missing") {
        warnings.push(`${where}: ${ref.path} is not in the diff of ${short}`);
      } else if (view.snippet.kind === "empty") {
        const range = ref.startLine
          ? ` near lines ${ref.startLine}-${ref.endLine ?? ref.startLine}`
          : "";
        warnings.push(
          `${where}: no changed line of ${ref.path} in ${short}${range}`,
        );
      }
    }
  }
  for (const { commit, files } of supportFiles(
    guide,
    views.flatMap((v) => v.refs),
  )) {
    for (const f of files) {
      if (requiredTiers.includes(f.tier)) {
        warnings.push(
          `${f.tier} file not in any stop: ${f.path} (${commit.sha.slice(0, 7)})`,
        );
      }
    }
  }
  return warnings;
}

/** A code block of the story page: a file at a revision. */
export interface CommentTarget {
  /** The guide commit's sha; undefined for a "before" excerpt at the base. */
  sha: string | undefined;
  path: string;
  /** The full sha whose version of the file the block's lines are on. */
  revision: string;
}

/** A review comment placed on the story page's blocks for its file and revision. */
export interface PlacedComment {
  id: string;
  /** The block's guide commit sha; null for the base. */
  sha: string | null;
  path: string;
  startLine: number;
  endLine: number;
  text: string;
}

/** The review comments made on a target's file at its revision, once per distinct target. */
export function placeComments(
  targets: CommentTarget[],
  comments: readonly ReviewComment[],
): PlacedComment[] {
  const seen = new Set<string>();
  const unique = targets.filter((t) => {
    const key = `${t.sha ?? ""}:${t.path}`;
    return seen.has(key) ? false : (seen.add(key), true);
  });
  return comments.flatMap((c) =>
    unique
      .filter(
        (t) =>
          t.path === c.path &&
          c.shortSha !== undefined &&
          c.shortSha !== "" &&
          t.revision.startsWith(c.shortSha),
      )
      .map((t) => ({
        id: c.id,
        sha: t.sha ?? null,
        path: c.path,
        startLine: c.startLine,
        endLine: c.endLine,
        text: c.text,
      })),
  );
}
