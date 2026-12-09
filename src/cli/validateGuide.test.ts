import { describe, expect, it } from "vitest";
import { guideError, parseArgs } from "./validateGuide";

const valid = {
  branch: "eugene/foo",
  base: "c".repeat(40),
  createdAt: 1000,
  commits: [
    {
      sha: "a".repeat(40),
      patchId: "p1",
      subject: "feat: add x",
      summary: "adds x",
      files: [{ path: "src/a.ts", tier: "critical", reason: "core" }],
    },
  ],
};

describe("guideError", () => {
  it("accepts a valid guide", () => {
    expect(guideError(JSON.stringify(valid))).toBeUndefined();
  });

  it("names the offending field", () => {
    const guide = structuredClone(valid);
    delete (guide.commits[0].files[0] as { reason?: string }).reason;
    expect(guideError(JSON.stringify(guide))).toBe(
      "guide.commits[0].files[0].reason: expected a string",
    );
  });

  it("names the offending story field", () => {
    const guide = {
      ...valid,
      story: { title: "t", why: "w", chapters: [{ title: "c", stops: [{ title: "s", code: [{ sha: "a".repeat(7) }] }] }] },
    };
    expect(guideError(JSON.stringify(guide))).toBe(
      "guide.story.chapters[0].stops[0].code[0].path: expected a string",
    );
  });

  it("reports malformed JSON", () => {
    expect(guideError("{")).toMatch(/^invalid JSON: /);
  });
});

describe("parseArgs", () => {
  it("reads --story-tiers anywhere, critical only by default", () => {
    expect(parseArgs(["g.json", "/repo"])).toEqual({
      positional: ["g.json", "/repo"],
      tiers: ["critical"],
    });
    expect(parseArgs(["--story-tiers=critical,review", "g.json"])).toEqual({
      positional: ["g.json"],
      tiers: ["critical", "review"],
    });
    expect(parseArgs(["--story-tiers=critical", "g.json", "--story-tiers="])).toEqual({
      positional: ["g.json"],
      tiers: [],
    });
  });

  it("rejects an unknown tier, naming it", () => {
    expect(parseArgs(["g.json", "--story-tiers=critical,major"])).toEqual({
      error: "unknown tier in --story-tiers: major (expected critical, review, skim, skip)",
    });
  });
});
