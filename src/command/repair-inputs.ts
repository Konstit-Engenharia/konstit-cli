import type { ArgumentDefinition } from '../argument/types.js';
import type { CommandDefinition } from './schema.js';

import { parserCompletionCandidates } from '../parser/completions.js';
import {
  ErrorKind,
  type CliError,
} from '../result/error.js';
import { nextValueIndex } from './parsing/options.js';
import {
  groupAlternatives,
  requiredValues,
} from './parsing/relations.js';
import { rejectedTokens } from './parsing/values.js';
import { repairSchema } from './repair-compound.js';
import { rankSpellings } from './repair-spelling.js';

export function repairable(command: CommandDefinition, arg: ArgumentDefinition): boolean {
  return (
    !arg.hidden
    && !arg.sensitive
    && arg.deprecated === undefined
    && !command.overrides.some((rule) => rule.source === arg.name)
  );
}

/**
 * Match canonical spellings within the same command scope and token kind.
 *
 * @param {CommandDefinition} command - Command to inspect.
 * @param {readonly ArgumentDefinition[]} args - Arguments in scope.
 * @param {string} word - Token under consideration.
 * @param {readonly string[]} [ambiguous] - Names matching an ambiguous prefix.
 * @returns {Spelling[]} Canonical names ranked by similarity.
 */
export function repairNames(
  command: CommandDefinition,
  args: readonly ArgumentDefinition[],
  word: string,
  ambiguous?: readonly string[],
) {
  const names: string[] = [];
  if (word.startsWith('-')) {
    const long = word.startsWith('--');
    for (const arg of args) {
      const name = long ? arg.long : arg.short;
      if (name && repairable(command, arg)) {
        names.push((long ? '--' : '-') + name);
      }
    }
  } else {
    for (const child of command.subcommands) {
      if (!child.hidden && child.deprecated === undefined && (!ambiguous || ambiguous.includes(child.name))) {
        names.push(child.name);
      }
    }
  }
  return rankSpellings(word, names, !ambiguous);
}

export function repairTargets(error: CliError): readonly (string | undefined)[] {
  if (error.kind === ErrorKind.MissingRequiredArgument) {
    return [error.argumentName, ...error.relatedArguments];
  }
  if (groupAlternatives.has(error)) {
    return error.relatedArguments;
  }
  if (
    error.kind === ErrorKind.MissingDependency
    || error.kind === ErrorKind.NoEquals
    || error.kind === ErrorKind.TooFewValues
    || rejectedTokens.has(error)
  ) {
    return [error.argumentName];
  }
  return [];
}

// Use declared spellings only. Never call a dynamic provider to invent input.
export function repairValues(arg: ArgumentDefinition, expected?: unknown): readonly string[] {
  const values = parserCompletionCandidates(arg.parser).map((item) => item.value);
  if (expected === undefined) {
    return values;
  }
  if (
    typeof expected !== 'string'
    && typeof expected !== 'number'
    && typeof expected !== 'bigint'
    && typeof expected !== 'boolean'
    && expected !== null
  ) {
    return [];
  }
  const token = String(expected);
  if (arg.parser?.choices && !values.includes(token)) {
    return [];
  }
  return [token];
}

export interface InputSite {
  readonly type: 'insert' | 'set';
  readonly index: number;
  readonly prefix: string;
  readonly raw?: string;
}

/**
 * Each edit supplies one token. Partial occurrences resume after their last consumed value.
 *
 * @param {ArgumentDefinition} arg - Argument needing a value.
 * @param {CliError} error - Failure to correct.
 * @param {readonly string[]} argv - Tokens from the failed invocation.
 * @param {number} insertAt - Token index for insertion.
 * @returns {InputSite | undefined} Editable value location, if available.
 */
export function inputSite(
  arg: ArgumentDefinition,
  error: CliError,
  argv: readonly string[],
  insertAt: number,
): InputSite | undefined {
  if (arg.literal) {
    return;
  }
  const index = requiredValues.get(error)?.index ?? error.tokenIndex;
  if (index !== undefined && rejectedTokens.has(error) && (arg.valueDelimiter || repairSchema(arg.parser!))) {
    const word = argv[index]!;
    const start = word.length - (rejectedTokens.get(error) ?? word.length);
    return { type: 'set', index, prefix: word.slice(0, start), raw: word.slice(start) };
  }
  if (error.kind === ErrorKind.TooFewValues && arg.repeatable && error.relatedArguments.length) {
    return { type: 'insert', index: insertAt, prefix: '--' + arg.long + '=' };
  }
  if (arg.maxValues !== 1 && error.kind === ErrorKind.TooFewValues) {
    const next = nextValueIndex.get(error);
    if (next !== undefined) {
      return { type: 'insert', index: next, prefix: '' };
    }
    return arg.kind === 'positional' ? { type: 'insert', index: argv.length, prefix: '' } : undefined;
  }
  if (arg.kind === 'positional') {
    if (index !== undefined) {
      return { type: 'set', index, prefix: '' };
    }
    return { type: 'insert', index: argv.length, prefix: '' };
  }
  const prefix = '--' + arg.long + '=';
  if (index === undefined) {
    return { type: 'insert', index: insertAt, prefix };
  }
  const word = argv[index]!;
  if (word === '--' + arg.long || (arg.short !== undefined && word === '-' + arg.short)) {
    if (requiredValues.get(error)?.index !== undefined && arg.minValues > 0 && !arg.hasDefaultMissingValue) {
      return { type: 'set', index: index + 1, prefix: '' };
    }
    return { type: 'set', index, prefix };
  }
  if (word.startsWith(prefix)) {
    return { type: 'set', index, prefix };
  }
  if (rejectedTokens.has(error) && !word.startsWith('-')) {
    return { type: 'set', index, prefix: '' };
  }
  return;
}
