import type { ArgumentDefinition } from './types.js';

/**
 * Compare resolved values without exposing selector keys or error details in diagnostics.
 *
 * @param {ArgumentDefinition} argument - Argument with its uniqueness selector.
 * @param {readonly unknown[]} values - Resolved argument values.
 * @returns {string | undefined} Failure message, or undefined when the values pass.
 */
export function uniquenessIssue(
  { uniqueBy }: ArgumentDefinition,
  values: readonly unknown[],
): string | undefined {
  if (uniqueBy === undefined) {
    return new Set(values).size === values.length ? undefined : 'values must be unique';
  }
  const seen = new Set<unknown>();
  for (const value of values) {
    let key: unknown;
    try {
      key = uniqueBy(value);
    } catch {
      return 'could not determine a uniqueness key';
    }
    if ((typeof key === 'object' && key !== null) || typeof key === 'function') {
      return 'uniqueBy must return a primitive key';
    }
    if (seen.has(key)) {
      return 'values must have unique keys';
    }
    seen.add(key);
  }
  return undefined;
}
