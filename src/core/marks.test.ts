import { describe, expect, it } from "vitest";
import { fileLines, fileProgress, seenLines, setSeen } from "./marks";

const file = fileLines("p1:a.ts", [
  { side: "-", line: 2 },
  { side: "+", line: 2 },
  { side: "+", line: 3 },
]);

describe("fileProgress", () => {
  it("is none, partial or full by seen changed lines", () => {
    expect(fileProgress(new Set(), file)).toEqual({ seen: 0, total: 3, state: "none" });
    expect(fileProgress(new Set(["p1:a.ts:+3"]), file)).toEqual({
      seen: 1,
      total: 3,
      state: "partial",
    });
  });

  it("reads a file key, as stored by file checks before line marks, as every line seen", () => {
    expect(fileProgress(new Set(["p1:a.ts"]), file)).toEqual({
      seen: 3,
      total: 3,
      state: "full",
    });
  });

  it("is full for a file without changed lines only once checked", () => {
    const binary = fileLines("p1:img.png", []);
    expect(fileProgress(new Set(), binary).state).toBe("none");
    expect(fileProgress(setSeen(new Set(), binary, true), binary).state).toBe("full");
  });
});

describe("setSeen", () => {
  it("stores a fully seen file as its file key, a partly seen one by line", () => {
    const all = setSeen(new Set(["other"]), file, true);
    expect([...all]).toEqual(["other", "p1:a.ts"]);
    const part = setSeen(all, file, false, ["p1:a.ts:-2"]);
    expect([...part].sort()).toEqual(["other", "p1:a.ts:+2", "p1:a.ts:+3"]);
    expect([...setSeen(part, file, true, ["p1:a.ts:-2"])].sort()).toEqual([
      "other",
      "p1:a.ts",
    ]);
    expect([...setSeen(part, file, false)]).toEqual(["other"]);
  });
});

describe("seenLines", () => {
  it("gives a side's seen line numbers", () => {
    const marks = new Set(["p1:a.ts:+3", "p1:a.ts:-2"]);
    expect(seenLines(marks, file, "+")).toEqual([3]);
    expect(seenLines(marks, file, "-")).toEqual([2]);
    expect(seenLines(new Set(["p1:a.ts"]), file, "+")).toEqual([2, 3]);
  });
});
