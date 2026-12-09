/** One commit's diff, read from `git show --format=%P --find-renames -U3`. */

export type DiffLine =
  | { kind: "add"; newNo: number; text: string }
  /** `at`: the new-side line the deletion sits before. */
  | { kind: "del"; oldNo: number; at: number; text: string }
  | { kind: "ctx"; oldNo: number; newNo: number; text: string };

export interface Hunk {
  newStart: number;
  newEnd: number;
  lines: DiffLine[];
}

export interface FileDiff {
  /** The new path; the old one for a deleted file. */
  path: string;
  /** Null for an added file. */
  oldPath: string | null;
  hunks: Hunk[];
}

export interface CommitDiff {
  parents: string[];
  /** Keyed by path, and by old path too for a rename. */
  files: Map<string, FileDiff>;
}

/** Reads each sha's diff once; undefined when reading it throws. */
export function diffCache(
  read: (sha: string) => CommitDiff,
): (sha: string) => CommitDiff | undefined {
  const cache = new Map<string, CommitDiff | undefined>();
  return (sha) => {
    if (!cache.has(sha)) {
      try {
        cache.set(sha, read(sha));
      } catch {
        cache.set(sha, undefined);
      }
    }
    return cache.get(sha);
  };
}

/** Args for `git` printing what `parseCommitShow` reads. */
export function commitShowArgs(sha: string): string[] {
  return [
    "-c",
    "core.quotePath=false",
    "show",
    "--format=%P",
    "--find-renames",
    "-U3",
    "--no-color",
    "--no-ext-diff",
    sha,
  ];
}

/** `a/<p> b/<p>` of a header without a rename: both halves are the same path. */
function headerPath(header: string): string | undefined {
  const length = (header.length - 5) / 2;
  if (!Number.isInteger(length) || length < 1) {
    return undefined;
  }
  const path = header.slice(2, 2 + length);
  return header === `a/${path} b/${path}` ? path : undefined;
}

function parseFile(chunk: string): FileDiff | undefined {
  const lines = chunk.split("\n");
  let oldPath: string | undefined;
  let newPath: string | undefined;
  const hunks: Hunk[] = [];
  let hunk: Hunk | undefined;
  let o = 0;
  let n = 0;
  for (const l of lines.slice(1)) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (m) {
      o = Number(m[1]);
      n = Number(m[3]);
      hunk = {
        newStart: n,
        newEnd: n + (m[4] === undefined ? 1 : Number(m[4])) - 1,
        lines: [],
      };
      hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      if (l.startsWith("--- ")) {
        oldPath = l.slice(4).replace(/^a\//, "");
      } else if (l.startsWith("+++ ")) {
        newPath = l.slice(4).replace(/^b\//, "");
      } else if (l.startsWith("rename from ")) {
        oldPath = l.slice(12);
      } else if (l.startsWith("rename to ")) {
        newPath = l.slice(10);
      }
      continue;
    }
    if (l.startsWith("+")) {
      hunk.lines.push({ kind: "add", newNo: n++, text: l.slice(1) });
    } else if (l.startsWith("-")) {
      hunk.lines.push({ kind: "del", oldNo: o++, at: n, text: l.slice(1) });
    } else if (l.startsWith(" ")) {
      hunk.lines.push({ kind: "ctx", oldNo: o++, newNo: n++, text: l.slice(1) });
    }
  }
  const fallback = headerPath(lines[0] ?? "");
  const before = oldPath === "/dev/null" ? null : (oldPath ?? fallback);
  const after = newPath === "/dev/null" ? undefined : (newPath ?? fallback);
  const path = after ?? before;
  if (!path) {
    return undefined;
  }
  return { path, oldPath: before ?? null, hunks };
}

export function parseCommitShow(text: string): CommitDiff {
  const [head = "", ...chunks] = text.split(/^diff --git /m);
  const parents = head.split("\n")[0]?.trim().split(/\s+/).filter(Boolean) ?? [];
  const files = new Map<string, FileDiff>();
  for (const chunk of chunks) {
    const file = parseFile(chunk);
    if (!file) {
      continue;
    }
    files.set(file.path, file);
    if (file.oldPath && file.oldPath !== file.path) {
      files.set(file.oldPath, file);
    }
  }
  return { parents, files };
}

export type Side = "+" | "-";

/** A changed line: added, by its new-side number, or deleted, by its old-side number. */
export interface ChangedLine {
  side: Side;
  line: number;
}

function changesOf(lines: SnippetLine[]): ChangedLine[] {
  return lines.flatMap((l): ChangedLine[] =>
    l.kind === "add"
      ? [{ side: "+", line: l.newNo }]
      : l.kind === "del"
        ? [{ side: "-", line: l.oldNo }]
        : [],
  );
}

export function changedLines(file: FileDiff | undefined): ChangedLine[] {
  return changesOf((file?.hunks ?? []).flatMap((h) => h.lines));
}

export const SNIPPET_CONTEXT = 3;
export const SNIPPET_MAX_LINES = 90;

export type SnippetLine = DiffLine | { kind: "gap" };

export type Snippet =
  | { kind: "missing" }
  | { kind: "empty" }
  | { kind: "lines"; lines: SnippetLine[]; more: number };

/** The diff lines within 3 lines of a new-side range (the whole diff without one), at most 90. */
export function sliceDiff(
  file: FileDiff | undefined,
  startLine?: number,
  endLine?: number,
): Snippet {
  if (!file) {
    return { kind: "missing" };
  }
  const lo = startLine ? startLine - SNIPPET_CONTEXT : -Infinity;
  const hi = startLine ? (endLine ?? startLine) + SNIPPET_CONTEXT : Infinity;
  const lines: SnippetLine[] = [];
  for (const h of file.hunks) {
    if (h.newEnd < lo || h.newStart > hi) {
      continue;
    }
    const kept = h.lines.filter((l) => {
      const at = l.kind === "del" ? l.at : l.newNo;
      return at >= lo && at <= hi;
    });
    if (!kept.length) {
      continue;
    }
    if (lines.length) {
      lines.push({ kind: "gap" });
    }
    lines.push(...kept);
  }
  if (!lines.some((l) => l.kind === "add" || l.kind === "del")) {
    return { kind: "empty" };
  }
  return {
    kind: "lines",
    lines: lines.slice(0, SNIPPET_MAX_LINES),
    more: Math.max(lines.length - SNIPPET_MAX_LINES, 0),
  };
}

/** The changed lines a snippet shows. */
export function snippetChanges(snippet: Snippet): ChangedLine[] {
  return snippet.kind === "lines" ? changesOf(snippet.lines) : [];
}

/** The new-side line a click on this diff line goes to. */
export function targetLine(line: DiffLine): number {
  return Math.max(line.kind === "del" ? line.at : line.newNo, 1);
}
