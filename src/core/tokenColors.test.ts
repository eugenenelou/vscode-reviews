import { describe, expect, it } from "vitest";
import { tokenColorVars } from "./tokenColors";

describe("tokenColorVars", () => {
  it("maps the simple keys, a color or { foreground }, to the page's variables", () => {
    expect(
      tokenColorVars(
        { variables: "#FFFFFF", comments: { foreground: "#888", fontStyle: "italic" }, textMateRules: [] },
        "Default Dark Modern",
      ),
    ).toEqual({ "--hl-variable": "#FFFFFF", "--hl-comment": "#888" });
  });

  it("lets the active theme's block win and ignores other themes' blocks", () => {
    expect(
      tokenColorVars(
        { strings: "#111111", "[Default Dark Modern]": { strings: "#222222" }, "[Other]": { numbers: "#333333" } },
        "Default Dark Modern",
      ),
    ).toEqual({ "--hl-string": "#222222" });
  });

  it("ignores values that aren't hex colors", () => {
    expect(tokenColorVars({ variables: "red; background: url(x)", types: 3 }, undefined)).toEqual({});
    expect(tokenColorVars(undefined, "x")).toEqual({});
  });
});
