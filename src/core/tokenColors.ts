/** The simple `editor.tokenColorCustomizations` keys and the story page's color variable for each. */
const KEYS: Record<string, string> = {
  comments: "--hl-comment",
  strings: "--hl-string",
  keywords: "--hl-keyword",
  numbers: "--hl-number",
  types: "--hl-type",
  functions: "--hl-function",
  variables: "--hl-variable",
};

const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function colorOf(value: unknown): string | undefined {
  const color =
    typeof value === "object" && value !== null
      ? (value as { foreground?: unknown }).foreground
      : value;
  return typeof color === "string" && COLOR.test(color) ? color : undefined;
}

function read(block: unknown, into: Record<string, string>): void {
  if (typeof block !== "object" || block === null) {
    return;
  }
  for (const [key, variable] of Object.entries(KEYS)) {
    const color = colorOf((block as Record<string, unknown>)[key]);
    if (color) {
      into[variable] = color;
    }
  }
}

/**
 * The story page's color variables the user's token color customizations
 * override: the top-level simple keys, then those of the active theme's
 * `[Theme Name]` block. A key's value is a color or `{ foreground }`; anything
 * that isn't a hex color is ignored. textMateRules are not read.
 */
export function tokenColorVars(
  customizations: unknown,
  themeName: string | undefined,
): Record<string, string> {
  const vars: Record<string, string> = {};
  read(customizations, vars);
  if (themeName && typeof customizations === "object" && customizations !== null) {
    read((customizations as Record<string, unknown>)[`[${themeName}]`], vars);
  }
  return vars;
}
