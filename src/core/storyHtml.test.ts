import { describe, expect, it } from "vitest";
import { excerptLines, inline, prose, splitRows } from "./storyHtml";

describe("excerptLines", () => {
  const text = Array.from({ length: 60 }, (_, i) => `l${i + 1}`).join("\n");

  it("shows 10 lines without an end and 25 at most", () => {
    expect(excerptLines(text, 5).map((l) => l.no)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(excerptLines(text, 1, 50)).toHaveLength(25);
    expect(excerptLines(text, 3, 4)).toEqual([
      { no: 3, text: "l3" },
      { no: 4, text: "l4" },
    ]);
  });
});

describe("splitRows", () => {
  it("puts context on both sides and each block's deletions beside its additions", () => {
    const ctx = { kind: "ctx", oldNo: 1, newNo: 1, text: "a" } as const;
    const del1 = { kind: "del", oldNo: 2, at: 2, text: "b" } as const;
    const del2 = { kind: "del", oldNo: 3, at: 2, text: "c" } as const;
    const add = { kind: "add", newNo: 2, text: "B" } as const;
    const add2 = { kind: "add", newNo: 9, text: "z" } as const;
    expect(splitRows([ctx, del1, del2, add, { kind: "gap" }, add2])).toEqual([
      { kind: "pair", left: ctx, right: ctx },
      { kind: "pair", left: del1, right: add },
      { kind: "pair", left: del2, right: undefined },
      { kind: "gap" },
      { kind: "pair", left: undefined, right: add2 },
    ]);
  });
});

describe("inline", () => {
  it("escapes HTML before rendering code, bold and http links", () => {
    expect(inline("<b> `x<y>` **z** [a](https://e.com/?q=1&r=2) [j](javascript:alert(1))")).toBe(
      '&lt;b&gt; <code>x&lt;y&gt;</code> <strong>z</strong> <a href="https://e.com/?q=1&amp;r=2">a</a> [j](javascript:alert(1))',
    );
  });

  it("splits prose into paragraphs on blank lines", () => {
    expect(prose("a\n\n  \nb")).toBe("<p>a</p><p>b</p>");
  });
});
