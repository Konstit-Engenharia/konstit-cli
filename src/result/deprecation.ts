/** A warning collected while parsing a deprecated command, argument, or alias. */
export interface DeprecationWarning {
  /** The warning discriminator. */
  readonly kind: 'deprecated';
  /** The kind of CLI declaration that triggered the warning. */
  readonly target: 'command' | 'argument' | 'alias';
  /** The declaration name or deprecated alias spelling. */
  readonly name: string;
  /** The deprecation guidance configured for the declaration or alias. */
  readonly message: string;
  /** Canonical command names from the root to the command where the warning arose. */
  readonly commandPath: readonly string[];
  /** The canonical argument name for an argument or argument-alias warning. */
  readonly argumentName?: string;
}

const warningsByResult = new WeakMap<object, readonly DeprecationWarning[]>();
const noWarnings: readonly DeprecationWarning[] = Object.freeze([]);

/**
 * Reads warnings without writing output. Results from parse() and tryParse() are supported.
 *
 * @param {object} result - Result of parsing the invocation.
 * @returns {readonly DeprecationWarning[]} Warnings associated with this result.
 */
export function getWarnings(result: object): readonly DeprecationWarning[] {
  return warningsByResult.get(result) ?? noWarnings;
}

/**
 * Attaches an immutable warning snapshot to a parse result or error.
 *
 * @param {object} result - Result of parsing the invocation.
 * @param {readonly DeprecationWarning[]} warnings - Deprecation warnings for this invocation.
 */
export function setWarnings(result: object, warnings: readonly DeprecationWarning[]): void {
  warningsByResult.set(result, Object.freeze([...warnings]));
}

/**
 * Collects each deprecated spelling once per command path and argument.
 *
 * @param {DeprecationWarning[]} warnings - Deprecation warnings for this invocation.
 * @param {DeprecationWarning['target']} target - Kind of deprecated item.
 * @param {string} name - Deprecated spelling.
 * @param {string | undefined} message - Deprecation notice.
 * @param {readonly string[]} commandPath - Canonical command path.
 * @param {string} [argumentName] - Canonical argument name.
 */
export function collectDeprecation(
  warnings: DeprecationWarning[],
  target: DeprecationWarning['target'],
  name: string,
  message: string | undefined,
  commandPath: readonly string[],
  argumentName?: string,
): void {
  if (message === undefined) {
    return;
  }
  if (
    warnings.some(
      (warning) =>
        warning.target === target
        && warning.name === name
        && warning.argumentName === argumentName
        && warning.commandPath.length === commandPath.length
        && warning.commandPath.every((part, index) => part === commandPath[index]),
    )
  ) {
    return;
  }
  warnings.push(
    Object.freeze({
      kind: 'deprecated',
      target,
      name,
      message,
      commandPath: Object.freeze([...commandPath]),
      ...(argumentName === undefined ? {} : { argumentName }),
    }),
  );
}

/**
 * Validates messages against aliases already registered on a definition.
 *
 * @param {unknown} value - Deprecation messages to validate.
 * @param {readonly string[]} aliases - Registered alternative spellings.
 */
export function validateDeprecatedAliases(value: unknown, aliases: readonly string[]): void {
  if (value === undefined) {
    return;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('deprecatedAliases must be an object mapping declared aliases to messages');
  }
  for (const [name, message,] of Object.entries(value)) {
    if (!aliases.includes(name)) {
      throw new TypeError(`Deprecated alias '${name}' must be a declared alias`);
    }
    if (typeof message !== 'string') {
      throw new TypeError(`Deprecation message for alias '${name}' must be a string`);
    }
  }
}
