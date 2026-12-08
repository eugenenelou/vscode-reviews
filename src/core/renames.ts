/**
 * The path a file had before a rename, read from `git diff --name-status -z`
 * output; undefined when the output records no rename to `path`.
 */
export function renamedFrom(nameStatus: string, path: string): string | undefined {
  const fields = nameStatus.split("\0");
  let index = 0;
  while (index < fields.length) {
    const status = fields[index];
    if (status.startsWith("R") || status.startsWith("C")) {
      if (status.startsWith("R") && fields[index + 2] === path) {
        return fields[index + 1];
      }
      index += 3;
    } else {
      index += 2;
    }
  }
  return undefined;
}
