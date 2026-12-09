import { describe, expect, it } from "vitest";
import {
  changedLines,
  parseCommitShow,
  sliceDiff,
  snippetChanges,
  targetLine,
  type FileDiff,
} from "./patch";

const SHOW = `p1 p2

diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,5 +1,6 @@
 one
-two
+TWO
+two and a half
 three
 four
 five
@@ -20,3 +21,2 @@ function f() {
 twenty
-twenty-one
 twenty-two
diff --git a/old/b.ts b/new/b.ts
similarity index 90%
rename from old/b.ts
rename to new/b.ts
index 3..4 100644
--- a/old/b.ts
+++ b/new/b.ts
@@ -2,2 +2,2 @@
 keep
-+++ looks like a header
++--- looks like a header
diff --git a/moved.ts b/renamed.ts
similarity index 100%
rename from moved.ts
rename to renamed.ts
diff --git a/added.ts b/added.ts
new file mode 100644
index 0..5
--- /dev/null
+++ b/added.ts
@@ -0,0 +1,2 @@
+first
+second
\\ No newline at end of file
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
index 6..0
--- a/gone.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-was
-here
diff --git a/img.png b/img.png
new file mode 100644
index 0..7
Binary files /dev/null and b/img.png differ
`;

const diff = parseCommitShow(SHOW);

describe("parseCommitShow", () => {
  it("reads the parents and every file, a rename under both paths", () => {
    expect(diff.parents).toEqual(["p1", "p2"]);
    expect([...diff.files.keys()]).toEqual([
      "src/a.ts",
      "new/b.ts",
      "old/b.ts",
      "renamed.ts",
      "moved.ts",
      "added.ts",
      "gone.ts",
      "img.png",
    ]);
    expect(diff.files.get("old/b.ts")).toBe(diff.files.get("new/b.ts"));
    expect(diff.files.get("added.ts")?.oldPath).toBeNull();
    expect(diff.files.get("gone.ts")?.oldPath).toBe("gone.ts");
  });

  it("reads a root commit without parents", () => {
    expect(parseCommitShow("\n\n").parents).toEqual([]);
  });
});

describe("changedLines", () => {
  it("keys added lines by new-side number, deleted ones by old-side number", () => {
    expect(changedLines(diff.files.get("src/a.ts"))).toEqual([
      { side: "-", line: 2 },
      { side: "+", line: 2 },
      { side: "+", line: 3 },
      { side: "-", line: 21 },
    ]);
  });

  it("reads renamed, added and deleted files; none for a pure rename or a binary", () => {
    expect(changedLines(diff.files.get("new/b.ts"))).toEqual([
      { side: "-", line: 3 },
      { side: "+", line: 3 },
    ]);
    expect(changedLines(diff.files.get("added.ts"))).toEqual([
      { side: "+", line: 1 },
      { side: "+", line: 2 },
    ]);
    expect(changedLines(diff.files.get("gone.ts"))).toEqual([
      { side: "-", line: 1 },
      { side: "-", line: 2 },
    ]);
    expect(changedLines(diff.files.get("renamed.ts"))).toEqual([]);
    expect(changedLines(diff.files.get("img.png"))).toEqual([]);
    expect(changedLines(undefined)).toEqual([]);
  });
});

function hunkFile(lines: number): FileDiff {
  return {
    path: "f",
    oldPath: "f",
    hunks: [
      {
        newStart: 1,
        newEnd: lines,
        lines: Array.from({ length: lines }, (_, i) => ({
          kind: "add" as const,
          newNo: i + 1,
          text: `${i + 1}`,
        })),
      },
    ],
  };
}

describe("sliceDiff", () => {
  const a = diff.files.get("src/a.ts")!;

  it("keeps the diff lines within 3 lines of the range", () => {
    const snippet = sliceDiff(a, 2, 2);
    expect(snippet.kind).toBe("lines");
    expect(snippetChanges(snippet)).toEqual([
      { side: "-", line: 2 },
      { side: "+", line: 2 },
      { side: "+", line: 3 },
    ]);
    expect(snippet.kind === "lines" && snippet.lines.length).toBe(6);
  });

  it("shows the whole diff without a range, a gap between hunks", () => {
    const snippet = sliceDiff(a);
    expect(snippet.kind === "lines" && snippet.lines.map((l) => l.kind)).toEqual([
      "ctx", "del", "add", "add", "ctx", "ctx", "ctx", "gap", "ctx", "del", "ctx",
    ]);
  });

  it("is empty for a range with no changed line, missing for a file not in the diff", () => {
    expect(sliceDiff(a, 10, 12)).toEqual({ kind: "empty" });
    expect(sliceDiff(undefined, 1)).toEqual({ kind: "missing" });
  });

  it("stops at 90 lines and counts the rest", () => {
    const snippet = sliceDiff(hunkFile(100));
    expect(snippet.kind === "lines" && snippet.lines.length).toBe(90);
    expect(snippet.kind === "lines" && snippet.more).toBe(10);
    expect(snippetChanges(snippet)).toHaveLength(90);
  });
});

describe("targetLine", () => {
  it("sends a deleted line to the new-side line it sits before", () => {
    expect(targetLine({ kind: "del", oldNo: 21, at: 22, text: "" })).toBe(22);
    expect(targetLine({ kind: "add", newNo: 3, text: "" })).toBe(3);
    expect(targetLine({ kind: "del", oldNo: 1, at: 0, text: "" })).toBe(1);
  });
});
