import { describe, expect, it } from "vitest";
import { renamedFrom } from "./renames";

const OUTPUT = [
  "M", "src/kept.ts",
  "R087", "src/old.ts", "src/new.ts",
  "C100", "src/copied.ts", "src/copy.ts",
  "A", "src/added.ts",
  "",
].join("\0");

describe("renamedFrom", () => {
  it("returns the old path of a renamed file", () => {
    expect(renamedFrom(OUTPUT, "src/new.ts")).toBe("src/old.ts");
  });

  it("returns undefined for a file that is not the target of a rename", () => {
    for (const path of ["src/kept.ts", "src/added.ts", "src/old.ts", "src/copy.ts"]) {
      expect(renamedFrom(OUTPUT, path)).toBeUndefined();
    }
  });
});
