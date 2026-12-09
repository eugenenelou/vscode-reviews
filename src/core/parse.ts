/** Field validators for parsing JSON; each throws with the offending field's path. */

export function fail(where: string, message: string): never {
  throw new Error(`${where}: ${message}`);
}

export function str(value: unknown, where: string): string {
  if (typeof value !== "string") {
    fail(where, "expected a string");
  }
  return value;
}

export function line(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    fail(where, "expected a positive integer line");
  }
  return value;
}

export function arr(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) {
    fail(where, "expected an array");
  }
  return value;
}

export function obj(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(where, "expected an object");
  }
  return value as Record<string, unknown>;
}
