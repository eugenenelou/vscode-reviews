import type { ChangedLine, Side } from "./patch";

/**
 * Review marks are a set of keys. A seen changed line is
 * `<fileKey>:+<new line>` or `<fileKey>:-<old line>`; a file key alone
 * means every changed line of the file is seen, which is how a fully seen
 * file is stored (and how file checks were stored before line marks).
 */
export interface FileLines {
  fileKey: string;
  /** Keys of every changed line of the file. */
  all: string[];
}

export type FileState = "none" | "partial" | "full";

export function lineKey(fileKey: string, line: ChangedLine): string {
  return `${fileKey}:${line.side}${line.line}`;
}

export function fileLines(fileKey: string, lines: ChangedLine[]): FileLines {
  return { fileKey, all: lines.map((l) => lineKey(fileKey, l)) };
}

export function seenKeys(
  marks: ReadonlySet<string>,
  file: FileLines,
): Set<string> {
  return new Set(
    marks.has(file.fileKey) ? file.all : file.all.filter((k) => marks.has(k)),
  );
}

/** A file without changed lines (binary, mode change, pure rename) is full only once checked. */
export function fileProgress(
  marks: ReadonlySet<string>,
  file: FileLines,
): { seen: number; total: number; state: FileState } {
  const total = file.all.length;
  if (!total) {
    return { seen: 0, total, state: marks.has(file.fileKey) ? "full" : "none" };
  }
  const seen = seenKeys(marks, file).size;
  return {
    seen,
    total,
    state: seen === 0 ? "none" : seen === total ? "full" : "partial",
  };
}

/** The marks with `keys` (lines of `file`) seen or unseen; all keys of the file when omitted. */
export function setSeen(
  marks: ReadonlySet<string>,
  file: FileLines,
  on: boolean,
  keys: readonly string[] = file.all,
): Set<string> {
  const next = new Set(marks);
  if (!file.all.length) {
    if (on) {
      next.add(file.fileKey);
    } else {
      next.delete(file.fileKey);
    }
    return next;
  }
  const seen = seenKeys(marks, file);
  for (const key of keys) {
    if (on) {
      seen.add(key);
    } else {
      seen.delete(key);
    }
  }
  next.delete(file.fileKey);
  for (const key of file.all) {
    next.delete(key);
  }
  if (seen.size === file.all.length) {
    next.add(file.fileKey);
  } else {
    for (const key of seen) {
      next.add(key);
    }
  }
  return next;
}

/** Numbers of the seen changed lines on one side: new-side for "+", old-side for "-". */
export function seenLines(
  marks: ReadonlySet<string>,
  file: FileLines,
  side: Side,
): number[] {
  const prefix = `${file.fileKey}:${side}`;
  return [...seenKeys(marks, file)]
    .filter((k) => k.startsWith(prefix))
    .map((k) => Number(k.slice(prefix.length)));
}
