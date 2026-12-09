import { describe, expect, it } from "vitest";
import { parseGuide, type Guide } from "./guide";
import { parseCommitShow } from "./patch";
import {
  placeComments,
  requiredTiers,
  stopLines,
  stopState,
  stopViews,
  storyWarnings,
  supportFiles,
} from "./storyModel";

const SHA = "a".repeat(40);

const SHOW = `p0

diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
 one
-two
+TWO
 three
@@ -40,2 +40,3 @@
 forty
+forty and a half
 forty-one
diff --git a/old.ts b/new.ts
similarity index 90%
rename from old.ts
rename to new.ts
--- a/old.ts
+++ b/new.ts
@@ -1,1 +1,1 @@
-x
+y
`;

function guide(stops: unknown[], files: unknown[]): Guide {
  return parseGuide("g", {
    branch: "b",
    base: "c".repeat(40),
    createdAt: 1,
    commits: [{ sha: SHA, patchId: "p1", subject: "s", summary: "", files }],
    story: { title: "t", why: "w", chapters: [{ title: "c", stops }] },
  });
}

const diff = parseCommitShow(SHOW);
const diffOf = () => diff;
const FILES = [
  { path: "src/a.ts", tier: "critical", reason: "" },
  { path: "new.ts", tier: "review", reason: "" },
  { path: "lock.json", tier: "skip", reason: "generated" },
];

describe("stopLines", () => {
  it("is the changed lines the stop's snippets show, keyed by the guide file", () => {
    const g = guide(
      [
        {
          title: "s",
          code: [
            { sha: "aaaaaaa", path: "src/a.ts", startLine: 1, endLine: 2 },
            { sha: SHA, path: "old.ts" },
          ],
        },
      ],
      FILES,
    );
    const [view] = stopViews(g, diffOf);
    const groups = stopLines(view!.refs);
    expect(groups.map((g) => [g.file.fileKey, g.keys])).toEqual([
      ["p1:src/a.ts", ["p1:src/a.ts:-2", "p1:src/a.ts:+2"]],
      ["p1:new.ts", ["p1:new.ts:-1", "p1:new.ts:+1"]],
    ]);
    expect(groups[0]!.file.all).toHaveLength(3);
  });

  it("derives the stop's state from the marks", () => {
    const g = guide([{ title: "s", code: [{ sha: SHA, path: "src/a.ts", startLine: 2 }] }], FILES);
    const groups = stopLines(stopViews(g, diffOf)[0]!.refs);
    expect(stopState(new Set(), groups)).toBe("none");
    expect(stopState(new Set(["p1:src/a.ts:+2"]), groups)).toBe("partial");
    expect(stopState(new Set(["p1:src/a.ts"]), groups)).toBe("full");
    expect(stopState(new Set(), [])).toBeUndefined();
  });
});

describe("storyWarnings", () => {
  it("names refs outside the diff, ranges without a changed line and unshown files of the required tiers", () => {
    const g = guide(
      [
        {
          title: "s",
          code: [
            { sha: SHA, path: "src/a.ts", startLine: 20, endLine: 22 },
            { sha: SHA, path: "nope.ts" },
          ],
        },
      ],
      FILES,
    );
    expect(storyWarnings(g, diffOf, ["critical", "review"])).toEqual([
      'stop "s": no changed line of src/a.ts in aaaaaaa near lines 20-22',
      'stop "s": nope.ts is not in the diff of aaaaaaa',
      "review file not in any stop: new.ts (aaaaaaa)",
    ]);
    expect(storyWarnings(g, () => undefined, [])[0]).toBe(
      'stop "s": could not read the diff of aaaaaaa',
    );
  });

  it("names only unshown files of the required tiers", () => {
    const g = guide([{ title: "s", code: [{ sha: SHA, path: "new.ts" }] }], FILES);
    expect(storyWarnings(g, diffOf, ["critical"])).toEqual([
      "critical file not in any stop: src/a.ts (aaaaaaa)",
    ]);
    const shownCritical = guide([{ title: "s", code: [{ sha: SHA, path: "src/a.ts" }] }], FILES);
    expect(storyWarnings(shownCritical, diffOf, ["critical"])).toEqual([]);
    expect(storyWarnings(g, diffOf, [])).toEqual([]);
  });
});

describe("requiredTiers", () => {
  it("keeps the known tiers of an array, defaulting a non-array", () => {
    expect(requiredTiers("critical")).toEqual(["critical"]);
    expect(requiredTiers(["review", "major", "critical", "review"])).toEqual([
      "critical",
      "review",
    ]);
    expect(requiredTiers([])).toEqual([]);
  });
});

describe("supportFiles", () => {
  it("lists each commit's files no stop shows", () => {
    const g = guide([{ title: "s", code: [{ sha: SHA, path: "old.ts" }] }], FILES);
    const support = supportFiles(g, stopViews(g, diffOf)[0]!.refs);
    expect(support.map((c) => c.files.map((f) => f.path))).toEqual([
      ["src/a.ts", "lock.json"],
    ]);
  });
});

describe("placeComments", () => {
  const comment = (over: object) => ({
    id: "c1",
    path: "src/a.ts",
    startLine: 2,
    endLine: 3,
    shortSha: "bbbbbbb",
    text: "hm",
    ...over,
  });
  const target = { sha: SHA, path: "src/a.ts", revision: "b".repeat(40) };

  it("places a comment on each block of its file at its revision, once per block", () => {
    const base = { sha: undefined, path: "src/a.ts", revision: "b".repeat(40) };
    expect(placeComments([target, target, base], [comment({})])).toEqual([
      { id: "c1", sha: SHA, path: "src/a.ts", startLine: 2, endLine: 3, text: "hm" },
      { id: "c1", sha: null, path: "src/a.ts", startLine: 2, endLine: 3, text: "hm" },
    ]);
  });

  it("skips comments on another file, another revision or no revision", () => {
    expect(
      placeComments(
        [target],
        [
          comment({ path: "src/b.ts" }),
          comment({ shortSha: "ccccccc" }),
          comment({ shortSha: undefined }),
          comment({ shortSha: "" }),
        ],
      ),
    ).toEqual([]);
  });
});
