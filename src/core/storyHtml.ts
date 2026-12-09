import type { Guide, GuideCommit, GuideFile } from "./guide";
import type { FileState } from "./marks";
import { targetLine, type DiffLine, type SnippetLine } from "./patch";
import type { StoryBefore } from "./story";
import type { RefView, StopView } from "./storyModel";

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Inline markdown: `code`, **bold**, [links](https://…). */
export function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

/** Paragraphs split on blank lines. */
export function prose(s: string): string {
  return s
    .split(/\n\s*\n/)
    .filter((p) => p.trim())
    .map((p) => `<p>${inline(p.trim())}</p>`)
    .join("");
}

export interface ExcerptLine {
  no: number;
  text: string;
}

export const EXCERPT_MAX_LINES = 25;

/** Lines `line`..`endLine` of a file (10 from `line` without an end), 25 at most. */
export function excerptLines(
  text: string,
  line = 1,
  endLine?: number,
): ExcerptLine[] {
  const end = Math.min(endLine ?? line + 9, line + EXCERPT_MAX_LINES - 1);
  return text
    .split("\n")
    .slice(line - 1, end)
    .map((t, i) => ({ no: line + i, text: t }));
}

export interface StoryPage {
  guide: Guide;
  stops: StopView[];
  support: { commit: GuideCommit; files: GuideFile[] }[];
  /** A before item's code at the base; undefined when it has no path or the path isn't there. */
  excerpt: (item: StoryBefore) => ExcerptLine[] | undefined;
  /** Short sha of the branch head. */
  head: string;
  stopStates: (FileState | undefined)[];
}

const short = (sha: string) => sha.slice(0, 7);

function row(
  kind: string,
  oldNo: number | "",
  newNo: number | "",
  text: string,
  line?: number,
): string {
  const sign = kind === "add" ? "+" : kind === "del" ? "−" : " ";
  const target = line === undefined ? "" : ` data-line="${line}"`;
  return `<tr class="${kind}"${target}><td class="no">${oldNo}</td><td class="no">${newNo}</td><td class="code"><span class="sign">${sign}</span><span class="src">${esc(text)}</span></td></tr>`;
}

export type SplitRow =
  | { kind: "gap" }
  | { kind: "pair"; left?: DiffLine; right?: DiffLine };

/** Side-by-side rows: context on both sides, each change block's deletions beside its additions. */
export function splitRows(lines: SnippetLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      rows.push({ kind: "pair", left: dels[i], right: adds[i] });
    }
    dels = [];
    adds = [];
  };
  for (const l of lines) {
    if (l.kind === "del") {
      dels.push(l);
    } else if (l.kind === "add") {
      adds.push(l);
    } else {
      flush();
      rows.push(l.kind === "gap" ? l : { kind: "pair", left: l, right: l });
    }
  }
  flush();
  return rows;
}

function half(line: DiffLine | undefined, side: "old" | "new"): string {
  if (!line) {
    return '<td class="no empty"></td><td class="code empty"></td>';
  }
  const no =
    side === "old"
      ? line.kind === "add" ? "" : line.oldNo
      : line.kind === "del" ? "" : line.newNo;
  return `<td class="no ${line.kind}">${no}</td><td class="code ${line.kind}" data-line="${targetLine(line)}"><span class="src">${esc(line.text)}</span></td>`;
}

function splitTable(lines: SnippetLine[]): string {
  const rows = splitRows(lines)
    .map((r) =>
      r.kind === "gap"
        ? '<tr class="gap"><td colspan="4">⋯</td></tr>'
        : `<tr>${half(r.left, "old")}${half(r.right, "new")}</tr>`,
    )
    .join("");
  return `<table class="split"><colgroup><col class="nocol"><col><col class="nocol"><col></colgroup>${rows}</table>`;
}

function diffRows(lines: SnippetLine[]): string {
  return lines
    .map((l) =>
      l.kind === "gap"
        ? '<tr class="gap"><td></td><td></td><td>⋯</td></tr>'
        : row(
            l.kind,
            l.kind === "add" ? "" : l.oldNo,
            l.kind === "del" ? "" : l.newNo,
            l.text,
            targetLine(l),
          ),
    )
    .join("");
}

function refBlock(view: RefView): string {
  const { ref, snippet } = view;
  const first =
    snippet?.kind === "lines"
      ? snippet.lines.find((l): l is DiffLine => l.kind !== "gap")
      : undefined;
  const line = ref.startLine ?? (first ? targetLine(first) : 1);
  const head = `<div class="filehead" data-line="${line}"><span class="path">${esc(view.path)}</span><span class="sha">${short(ref.sha)}</span></div>`;
  const open = `<div class="diff" data-sha="${ref.sha}" data-path="${esc(view.path)}">`;
  if (!snippet || snippet.kind !== "lines") {
    const why = !snippet
      ? `Could not read the diff of ${short(ref.sha)}.`
      : snippet.kind === "missing"
        ? `Not changed in ${short(ref.sha)}.`
        : "No changed line in this range.";
    return `${open}${head}<div class="warn">${why}</div></div>`;
  }
  const note = ref.note ? `<div class="note">${inline(ref.note)}</div>` : "";
  const more = snippet.more
    ? `<div class="more">${snippet.more} more lines in the diff.</div>`
    : "";
  return `${open}${head}${note}${splitTable(snippet.lines)}<table class="unified">${diffRows(snippet.lines)}</table>${more}</div>`;
}

function beforeBlock(item: StoryBefore, lines: ExcerptLine[] | undefined): string {
  if (!item.path || !lines) {
    return "";
  }
  return `<div class="diff before" data-base data-path="${esc(item.path)}"><div class="filehead" data-line="${item.line ?? 1}"><span class="path">${esc(item.path)}</span><span class="sha">base</span></div><table>${lines
    .map((l) => row("ctx", "", l.no, l.text, l.no))
    .join("")}</table></div>`;
}

function slug(title: string, index: number): string {
  return `s${index}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
}

/** The story page's body: side navigation and main column. */
export function storyBody(page: StoryPage): string {
  const { guide } = page;
  const story = guide.story!;
  const nav: string[] = [];
  let stopIndex = 0;
  const chapters = story.chapters.map((chapter, ci) => {
    const views = page.stops.slice(stopIndex, stopIndex + chapter.stops.length);
    const navStops: string[] = [];
    const shas = [...new Set(views.flatMap((v) => v.refs.map((r) => r.ref.sha)))];
    const commits = shas
      .map((sha) => guide.commits.find((c) => c.sha === sha))
      .filter((c) => c !== undefined)
      .map(
        (c) =>
          `<span class="commit"><span class="sha">${short(c.sha)}</span> ${esc(c.subject)}</span>`,
      )
      .join("");
    const stops = views.map(({ stop, refs }) => {
      const index = stopIndex++;
      const id = slug(stop.title, index);
      const state = page.stopStates[index];
      navStops.push(
        `<a class="navstop ${stop.importance}" href="#${id}">${esc(stop.title)}</a>`,
      );
      const badge =
        stop.importance === "normal"
          ? ""
          : `<span class="badge ${stop.importance}">${stop.importance}</span>`;
      const box = `<label class="seen" title="Marks the changed lines this stop shows as reviewed"><input type="checkbox" data-stop="${index}" data-state="${state ?? ""}"${state === "full" ? " checked" : ""}${state === undefined ? " disabled" : ""}> reviewed</label>`;
      return `<section class="stop ${stop.importance}" id="${id}"><h3>${esc(stop.title)}${badge}${box}</h3>${prose(stop.prose)}${refs.map(refBlock).join("")}</section>`;
    });
    nav.push(
      `<a class="navch" href="#c${ci}">${ci + 1}. ${esc(chapter.title)}</a>${navStops.join("")}`,
    );
    return `<section class="chapter" id="c${ci}"><h2><span class="num">${ci + 1}</span>${esc(chapter.title)}</h2><div class="commits">${commits}</div><div class="blurb">${prose(chapter.blurb)}</div>${stops.join("")}</section>`;
  });

  const checks = [
    ...story.checks.map((t) => `<li>${inline(t)}</li>`),
    ...guide.commits.flatMap((c) =>
      c.flags.map(
        (f) => `<li><span class="sha">${short(c.sha)}</span> ${inline(f)}</li>`,
      ),
    ),
  ];
  const support = page.support.map(
    ({ commit, files }) =>
      `<h4><span class="sha">${short(commit.sha)}</span> ${esc(commit.subject)}</h4><ul>${files
        .map(
          (f) =>
            `<li><span class="tier ${f.tier}">${f.tier}</span><a href="#" data-sha="${commit.sha}" data-path="${esc(f.path)}" data-line="1">${esc(f.path)}</a> — ${inline(f.reason)}</li>`,
        )
        .join("")}</ul>`,
  );
  const before = story.before
    .map(
      (b) =>
        `<div class="beforeitem">${prose(b.text)}${beforeBlock(b, page.excerpt(b))}</div>`,
    )
    .join("");
  const ticket = story.ticket
    ? `<a class="ticket" href="${esc(story.ticket.url)}">${esc(story.ticket.id)}</a>`
    : "";

  const navHtml =
    `<nav><div class="navtitle">${esc(story.title)}</div><a class="navch" href="#why">Why</a>` +
    (before ? '<a class="navch" href="#before">Before this branch</a>' : "") +
    (story.map ? '<a class="navch" href="#map">Map</a>' : "") +
    nav.join("") +
    (checks.length ? '<a class="navch" href="#checks">Check before you approve</a>' : "") +
    (support.length ? '<a class="navch" href="#support">Support</a>' : "") +
    "</nav>";
  const main =
    `<main><header><div class="layout"><button data-layout="split">Split</button><button data-layout="unified">Unified</button></div><h1>${esc(story.title)}</h1><div class="meta">${ticket}<code>${esc(guide.branch)}</code> · ${short(guide.base)}..${esc(page.head)} · ${guide.commits.length} commits</div></header>` +
    `<section id="why"><h2>Why</h2>${prose(story.why)}</section>` +
    (before ? `<section id="before"><h2>Before this branch</h2>${before}</section>` : "") +
    (story.map
      ? `<section id="map"><h2>Map</h2><pre class="mermaid">${esc(story.map)}</pre></section>`
      : "") +
    chapters.join("") +
    (checks.length
      ? `<section id="checks"><h2>Check before you approve</h2><ul>${checks.join("")}</ul></section>`
      : "") +
    (support.length
      ? `<section id="support"><details><summary><h2>Support</h2> files no stop shows</summary>${support.join("")}</details></section>`
      : "") +
    "</main>";
  return navHtml + main;
}
