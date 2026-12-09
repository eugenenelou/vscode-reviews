import { arr, fail, line, obj, str } from "./parse";

export const IMPORTANCES = ["critical", "normal", "context"] as const;
export type Importance = (typeof IMPORTANCES)[number];

/** Code a stop shows; lines are 1-indexed on that commit's version of the file. */
export interface StoryRef {
  /** A guide commit's full sha. */
  sha: string;
  path: string;
  startLine?: number;
  endLine?: number;
  note?: string;
}

export interface StoryStop {
  title: string;
  importance: Importance;
  prose: string;
  code: StoryRef[];
}

export interface StoryChapter {
  title: string;
  blurb: string;
  stops: StoryStop[];
}

/** How the system works at the base; lines are on the base's version. */
export interface StoryBefore {
  text: string;
  path?: string;
  line?: number;
  endLine?: number;
}

/** The branch told as one narrative, written by the /prepare-review skill. */
export interface Story {
  title: string;
  ticket?: { id: string; url: string };
  why: string;
  before: StoryBefore[];
  /** Mermaid flowchart source. */
  map?: string;
  chapters: StoryChapter[];
  checks: string[];
}

function optional<T>(
  value: unknown,
  parse: (value: unknown) => T,
): { value?: T } {
  return value === undefined ? {} : { value: parse(value) };
}

function opt<K extends string, T>(
  key: K,
  value: unknown,
  parse: (value: unknown) => T,
): Partial<Record<K, T>> {
  const parsed = optional(value, parse);
  return "value" in parsed ? ({ [key]: parsed.value } as Record<K, T>) : {};
}

function resolveSha(value: unknown, where: string, shas: string[]): string {
  const prefix = str(value, where);
  const matches = prefix.length >= 4 ? shas.filter((s) => s.startsWith(prefix)) : [];
  if (matches.length !== 1) {
    fail(
      where,
      matches.length
        ? "matches several guide commits"
        : "expected the sha (or a prefix of 4+ characters) of a guide commit",
    );
  }
  return matches[0]!;
}

function parseRef(value: unknown, where: string, shas: string[]): StoryRef {
  const ref = obj(value, where);
  const startLine = optional(ref.startLine, (v) => line(v, `${where}.startLine`)).value;
  const endLine = optional(ref.endLine, (v) => line(v, `${where}.endLine`)).value;
  if (endLine !== undefined && startLine === undefined) {
    fail(`${where}.endLine`, "needs a startLine");
  }
  if (startLine !== undefined && endLine !== undefined && endLine < startLine) {
    fail(where, "endLine is before startLine");
  }
  return {
    sha: resolveSha(ref.sha, `${where}.sha`, shas),
    path: str(ref.path, `${where}.path`),
    ...(startLine === undefined ? {} : { startLine }),
    ...(endLine === undefined ? {} : { endLine }),
    ...opt("note", ref.note, (v) => str(v, `${where}.note`)),
  };
}

function parseStop(value: unknown, where: string, shas: string[]): StoryStop {
  const stop = obj(value, where);
  const importance = str(stop.importance ?? "normal", `${where}.importance`);
  if (!(IMPORTANCES as readonly string[]).includes(importance)) {
    fail(`${where}.importance`, `expected one of ${IMPORTANCES.join(", ")}`);
  }
  return {
    title: str(stop.title, `${where}.title`),
    importance: importance as Importance,
    prose: str(stop.prose ?? "", `${where}.prose`),
    code: arr(stop.code ?? [], `${where}.code`).map((r, i) =>
      parseRef(r, `${where}.code[${i}]`, shas),
    ),
  };
}

function parseChapter(
  value: unknown,
  where: string,
  shas: string[],
): StoryChapter {
  const chapter = obj(value, where);
  return {
    title: str(chapter.title, `${where}.title`),
    blurb: str(chapter.blurb ?? "", `${where}.blurb`),
    stops: arr(chapter.stops, `${where}.stops`).map((s, i) =>
      parseStop(s, `${where}.stops[${i}]`, shas),
    ),
  };
}

function parseBefore(value: unknown, where: string): StoryBefore {
  const item = obj(value, where);
  const path = optional(item.path, (v) => str(v, `${where}.path`)).value;
  const at = optional(item.line, (v) => line(v, `${where}.line`)).value;
  const endLine = optional(item.endLine, (v) => line(v, `${where}.endLine`)).value;
  if ((at !== undefined || endLine !== undefined) && path === undefined) {
    fail(`${where}.path`, "expected a string with line or endLine");
  }
  if (at !== undefined && endLine !== undefined && endLine < at) {
    fail(where, "endLine is before line");
  }
  return {
    text: str(item.text, `${where}.text`),
    ...(path === undefined ? {} : { path }),
    ...(at === undefined ? {} : { line: at }),
    ...(endLine === undefined ? {} : { endLine }),
  };
}

/** Validates a guide's story; `shas` are the guide commits' shas, which ref shas resolve against. */
export function parseStory(value: unknown, where: string, shas: string[]): Story {
  const story = obj(value, where);
  return {
    title: str(story.title, `${where}.title`),
    ...opt("ticket", story.ticket, (v) => {
      const ticket = obj(v, `${where}.ticket`);
      return {
        id: str(ticket.id, `${where}.ticket.id`),
        url: str(ticket.url, `${where}.ticket.url`),
      };
    }),
    why: str(story.why, `${where}.why`),
    before: arr(story.before ?? [], `${where}.before`).map((b, i) =>
      parseBefore(b, `${where}.before[${i}]`),
    ),
    ...opt("map", story.map, (v) => str(v, `${where}.map`)),
    chapters: arr(story.chapters, `${where}.chapters`).map((c, i) =>
      parseChapter(c, `${where}.chapters[${i}]`, shas),
    ),
    checks: arr(story.checks ?? [], `${where}.checks`).map((c, i) =>
      str(c, `${where}.checks[${i}]`),
    ),
  };
}
