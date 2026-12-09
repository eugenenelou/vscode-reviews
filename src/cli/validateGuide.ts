import { readFileSync } from "node:fs";
import { parseGuide, TIERS, type Guide, type Tier } from "../core/guide";
import { diffCache } from "../core/patch";
import { DEFAULT_REQUIRED_TIERS, storyWarnings } from "../core/storyModel";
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
export function repoWarnings(
  guide: Guide,
  root: string,
  requiredTiers: readonly Tier[],
): string[] {
  const diffs = diffCache((sha) => commitDiff(root, sha));
  return storyWarnings(guide, (commit) => diffs(commit.sha), requiredTiers);
}

const TIERS_FLAG = "--story-tiers=";

/**
 * The positional arguments and the required story tiers, or the reason the
 * arguments are invalid. The last `--story-tiers=` wins, so a caller's flag
 * overrides the one the installed wrapper puts first.
 */
export function parseArgs(
  args: string[],
): { positional: string[]; tiers: readonly Tier[] } | { error: string } {
  let tiers: readonly Tier[] = DEFAULT_REQUIRED_TIERS;
  const positional: string[] = [];
  for (const arg of args) {
    if (!arg.startsWith(TIERS_FLAG)) {
      positional.push(arg);
      continue;
    }
    const names = arg.slice(TIERS_FLAG.length).split(",").filter(Boolean);
    const unknown = names.find((n) => !(TIERS as readonly string[]).includes(n));
    if (unknown !== undefined) {
      return {
        error: `unknown tier in --story-tiers: ${unknown} (expected ${TIERS.join(", ")})`,
      };
    }
    tiers = names as Tier[];
  }
  return { positional, tiers };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const usage =
    "usage: validate-guide <guide.json> [repo root] [--story-tiers=critical,review]";
  if ("error" in args) {
    console.error(`${args.error}\n${usage}`);
    process.exit(2);
  }
  const [path, root] = args.positional;
  if (!path) {
    console.error(usage);
    process.exit(2);
  }
  const read = readGuide(readFileSync(path, "utf8"));
  if ("error" in read) {
    console.error(read.error);
    process.exit(1);
  }
  const warnings = root ? repoWarnings(read.guide, root, args.tiers) : [];
  for (const warning of warnings) {
    console.error(`warning: ${warning}`);
  }
  if (warnings.length) {
    process.exit(1);
  }
}
