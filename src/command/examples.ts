import type {
  CommandDefinition,
  CommandExampleDefinition,
  CommandExampleInput,
} from './schema.js';

import {
  ArgumentAction,
  collectsArgumentValues,
  type ArgumentDefinition,
} from '../argument/index.js';
import { shellQuote } from '../completion/quotes.js';
import {
  isAuthoritativeEnumParser,
  parsers,
  type ValueParser,
} from '../parser/index.js';
import { getValueSource } from '../result/value-source.js';
import { tryParseConfigured } from './parse.js';
import {
  matchSubcommand,
  splitArgumentValue,
} from './parsing/recognition.js';

interface ExampleValue {
  readonly token: string;
  readonly value: string | number | bigint | boolean;
}

const contextFreeParsers = new Set<ValueParser<unknown>>([
  parsers.string,
  parsers.integer,
  parsers.float,
  parsers.bigint,
  parsers.boolean,
  parsers.url,
  parsers.date,
  parsers.duration,
  parsers.byteSize,
]);

function exampleError(definition: CommandDefinition, message: string): TypeError {
  return new TypeError(`Invalid example for '${definition.name}': ${message}`);
}

function exampleValues(definition: CommandDefinition, argument: ArgumentDefinition, input: unknown): ExampleValue[] {
  const isArray = Array.isArray(input);
  const collectsValues = collectsArgumentValues(argument);
  if (collectsValues !== isArray && !(isArray && input.length === 0 && argument.minValues === 0)) {
    throw exampleError(definition, `'${argument.name}' requires ${collectsValues ? 'an array' : 'one value'}`);
  }
  const values: readonly unknown[] = isArray ? Array.from(input) : [input];
  if (argument.joinWith !== undefined && values.length > 1) {
    throw exampleError(definition, `'${argument.name}' accepts at most one joined value`);
  }
  return values.flatMap((value) => {
    if (
      typeof value !== 'string'
      && typeof value !== 'boolean'
      && typeof value !== 'bigint'
      && (typeof value !== 'number' || !Number.isFinite(value))
    ) {
      throw exampleError(definition, `'${argument.name}' requires printable scalar values`);
    }
    const raw = String(value);
    if (/[\p{Cc}\p{Cf}]/u.test(raw)) {
      throw exampleError(definition, `'${argument.name}' requires printable scalar values`);
    }
    const tokens = argument.joinWith === undefined ? splitArgumentValue(argument, raw) : [raw];
    return tokens.map((token) => ({ token, value: token === raw ? value : token }));
  });
}

/**
 * Fill earlier occurrences first, reserving the minimum arity for every later one.
 *
 * @param {CommandDefinition} definition - Command definition.
 * @param {ArgumentDefinition} argument - Argument declaration.
 * @param {readonly ExampleValue[]} values - Example values in command-line order.
 * @yields {readonly ExampleValue[]} Values for one occurrence.
 */
function* optionOccurrences(
  definition: CommandDefinition,
  argument: ArgumentDefinition,
  values: readonly ExampleValue[],
): Generator<readonly ExampleValue[]> {
  const maximum = argument.maxValues ?? values.length;
  const count = argument.repeatable && maximum > 0 ? Math.max(1, Math.ceil(values.length / maximum)) : 1;
  if (values.length < count * argument.minValues && !argument.hasDefaultMissingValue) {
    throw exampleError(definition, `'${argument.name}' requires at least ${argument.minValues} values per occurrence`);
  }
  let start = 0;
  for (let remaining = count - 1; remaining > 0; remaining -= 1) {
    const end = Math.min(start + maximum, values.length - remaining * argument.minValues);
    yield values.slice(start, end);
    start = end;
  }
  // A zero-value occurrence still emits the option itself.
  yield values.slice(start);
}

function namedExampleTokens(
  definition: CommandDefinition,
  argument: ArgumentDefinition,
  input: unknown,
  values: readonly ExampleValue[],
): string[] {
  const option = argument.long === undefined ? `-${argument.short}` : `--${argument.long}`;
  if (argument.kind === 'flag') {
    if (typeof input !== 'boolean') {
      throw exampleError(definition, `'${argument.name}' requires a boolean`);
    }
    if (argument.negativeLong !== undefined) {
      return [input ? option : `--${argument.negativeLong}`];
    }
    return input === (argument.action !== ArgumentAction.SetFalse) ? [option] : [];
  }
  if (argument.kind === 'count') {
    if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0) {
      throw exampleError(definition, `'${argument.name}' requires a nonnegative integer`);
    }
    return Array.from({ length: input }, () => option);
  }

  const tokens: string[] = [];
  for (const occurrence of optionOccurrences(definition, argument, values)) {
    const raw = occurrence.map(({ token }) => token);
    const group = argument.valueDelimiter !== undefined && raw.length > 0 ? [raw.join(argument.valueDelimiter)] : raw;
    const first = group[0];
    if (
      first !== undefined
      && (argument.requireEquals
        || first.startsWith('-')
        || first === argument.valueTerminator
        || matchSubcommand(definition, first).kind !== 'none')
    ) {
      tokens.push(`${option}=${first}`, ...group.slice(1));
    } else {
      tokens.push(option, ...group);
    }
    if (
      argument.valueTerminator !== undefined
      && (argument.maxValues === null || occurrence.length < argument.maxValues)
      && !(first === undefined && argument.requireEquals && argument.hasDefaultMissingValue)
    ) {
      tokens.push(argument.valueTerminator);
    }
  }
  return tokens;
}

interface ExampleBinding {
  readonly argument: ArgumentDefinition;
  readonly values: readonly ExampleValue[];
  readonly tokens: readonly string[];
}

function bindExample(definition: CommandDefinition, args: Readonly<Record<string, unknown>>): ExampleBinding[] {
  for (const name of Object.keys(args)) {
    if (!definition.arguments.some((argument) => argument.name === name)) {
      throw exampleError(definition, `unknown argument '${name}'`);
    }
  }
  return definition.arguments.map((argument) => {
    const input = Object.hasOwn(args, argument.name) ? args[argument.name] : undefined;
    if (input === undefined) {
      return { argument, values: [], tokens: [] };
    }
    const values = argument.parser === undefined ? [] : exampleValues(definition, argument, input);
    const tokens = argument.kind === 'positional'
      ? values.map(({ token }) => token)
      : namedExampleTokens(definition, argument, input, values);
    return { argument, values, tokens };
  });
}

type ExampleLayout = { kind: 'interleaved'; } | { kind: 'escaped'; } | { kind: 'terminated'; boundary: number; } | {
  kind: 'literal-tail';
};

function layoutExample(definition: CommandDefinition, bindings: readonly ExampleBinding[]): string[] {
  const options: string[] = [];
  const positionals: string[] = [];
  const trailing: string[] = [];
  const last = bindings.findLastIndex(({ argument, tokens }) => argument.kind === 'positional' && tokens.length > 0);
  const canEscape = definition.arguments.find(({ kind }) => kind === 'positional')?.valueTerminator !== '--';
  let layout: ExampleLayout = { kind: 'interleaved' };
  for (const [index, { argument, tokens },] of bindings.entries()) {
    if (argument.kind !== 'positional') {
      options.push(...tokens);
      continue;
    }
    // A leading escape would consume the first positional if it owns the double dash.
    if (
      layout.kind === 'interleaved'
      && canEscape
      && argument.literal !== true
      && tokens.some(
        (token) => token.startsWith('-') || token === 'help' || matchSubcommand(definition, token).kind !== 'none',
      )
    ) {
      layout = { kind: 'escaped' };
    }
    const destination = argument.trailingVarArg ? trailing : positionals;
    destination.push(...tokens);
    if (
      index < last
      && argument.valueTerminator !== undefined
      && (argument.maxValues === null || tokens.length < argument.maxValues)
    ) {
      if (argument.valueTerminator === '--' && layout.kind === 'interleaved') {
        layout = { kind: 'terminated', boundary: positionals.length };
      }
      destination.push(argument.valueTerminator);
    }
  }
  if (layout.kind !== 'escaped' && definition.arguments.some(({ literal }) => literal === true)) {
    layout = { kind: 'literal-tail' };
  }

  switch (layout.kind) {
    case 'escaped':
      return [...options, '--', ...positionals, ...trailing];
    case 'literal-tail':
      return [...options, ...positionals, ...trailing];
    case 'terminated':
      return [...positionals.slice(0, layout.boundary), ...options, ...positionals.slice(layout.boundary), ...trailing];
    case 'interleaved':
      return [...positionals, ...options, ...(trailing.length === 0 ? [] : ['--', ...trailing])];
  }
}

/**
 * Replay through the real command grammar without invoking application parsers on documentation values.
 *
 * @param {CommandDefinition} definition - Command definition.
 * @param {readonly ExampleBinding[]} bindings - Argument bindings in scope.
 * @param {readonly string[]} argv - Command-line tokens without the runtime or script name.
 */
function validateExample(
  definition: CommandDefinition,
  bindings: readonly ExampleBinding[],
  argv: readonly string[],
): void {
  const remaining: ArrayIterator<ExampleValue>[] = [];
  const argumentsForValidation = bindings.map(({ argument, values }) => {
    const parser = argument.parser;
    if (parser === undefined) {
      return argument;
    }
    const expected = values.values();
    remaining.push(expected);
    return {
      ...argument,
      parser: {
        label: parser.label,
        parse(token: string) {
          const next = expected.next();
          if (next.done || next.value.token !== token) {
            throw new TypeError('value cannot be assigned to this argument');
          }
          return contextFreeParsers.has(parser) || isAuthoritativeEnumParser(parser)
            ? parser.parse(token)
            : next.value.value;
        },
      },
    };
  });
  const subcommands = definition.subcommands.map(({ validate: _validate, ...child }) => ({
    ...child,
    arguments: [],
    subcommands: [],
  }));
  const result = tryParseConfigured<Record<string, unknown>>(
    { ...definition, arguments: argumentsForValidation, subcommands },
    argv,
    false,
    { env: {} },
  );
  if (result.type === 'error') {
    throw exampleError(definition, result.error.message);
  }
  const assigned = result.type === 'display'
    ? argv.length === 0
    : (subcommands.length === 0 || result.value['subcommand'] === undefined)
      && bindings.every(
        ({ argument, tokens }) => tokens.length === 0 || getValueSource(result.value, argument.name) === 'cli',
      )
      && remaining.every((values) => values.next().done);
  if (!assigned) {
    throw exampleError(definition, 'the provided arguments cannot be represented in this command line');
  }
}

function compileExampleArgs(definition: CommandDefinition, args: Readonly<Record<string, unknown>>): string {
  const bindings = bindExample(definition, args);
  const argv = layoutExample(definition, bindings);
  validateExample(definition, bindings, argv);
  return argv.map((token) => (/^[a-zA-Z0-9_./:@%+=,-]+$/.test(token) ? token : shellQuote(token))).join(' ');
}

/**
 * Snapshots example input as shell text after checking the generated argument vector.
 *
 * @param {CommandDefinition} definition - Command definition.
 * @param {readonly CommandExampleInput[]} examples - Examples to validate and render.
 * @returns {readonly CommandExampleDefinition[]} Validated examples ready for display.
 */
export function prepareCommandExamples(
  definition: CommandDefinition,
  examples: readonly CommandExampleInput[],
): readonly CommandExampleDefinition[] {
  return Object.freeze(
    examples.map(({ command, args, description = '' }) =>
      Object.freeze(
        command === undefined ? { args: compileExampleArgs(definition, args), description } : { command, description },
      )
    ),
  );
}
