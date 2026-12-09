import { readFileSync } from "node:fs";
import { parseGuide, type Guide } from "../core/guide";
import { diffCache } from "../core/patch";
import { storyWarnings } from "../core/storyModel";
import { commitDiff } from "../cursor";

/** The guide a file's text holds, or the reason it is invalid. */
export function readGuide(text: string): { guide: Guide } | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { error: `invalid JSON: ${(error as Error).message}` };
  }
  try {
    return { guide: parseGuide("", json) };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

/** The reason a guide file's text is invalid, or undefined when it parses. */
export function guideError(text: string): string | undefined {
  const read = readGuide(text);
  return "error" in read ? read.error : undefined;
}

/** The story's warnings against the repo at `root`, reading each commit at its guide sha. */
export function repoWarnings(guide: Guide, root: string): string[] {
  const diffs = diffCache((sha) => commitDiff(root, sha));
  return storyWarnings(guide, (commit) => diffs(commit.sha));
}

if (require.main === module) {
  const [path, root] = process.argv.slice(2);
  if (!path) {
    console.error("usage: validate-guide <guide.json> [repo root]");
    process.exit(2);
  }
  const read = readGuide(readFileSync(path, "utf8"));
  if ("error" in read) {
    console.error(read.error);
    process.exit(1);
  }
  const warnings = root ? repoWarnings(read.guide, root) : [];
  for (const warning of warnings) {
    console.error(`warning: ${warning}`);
  }
  if (warnings.length) {
    process.exit(1);
  }
}
