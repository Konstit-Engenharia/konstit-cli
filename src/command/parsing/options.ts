import type { ArgumentDefinition } from '../../argument/index.js';
import {
  commandError,
  suggestToken,
  suggestTokenCandidates,
} from '../../help/diagnostics.js';
import { collectDeprecation } from '../../result/deprecation.js';
import { ErrorKind } from '../../result/error.js';
import type { CommandDefinition } from '../schema.js';
import {
  argumentLongNames,
  parseLongOptionToken,
  recognizeShortOptions,
} from './recognition.js';
import { missingInputError } from './relations.js';
import {
  availableArgumentBindings,
  deprecatedAliasMessage,
} from './state.js';
import { resolveSubcommandWithArguments } from './subcommands.js';
import type { ArgvCursor } from './transitions.js';
import type {
  GlobalBinding,
  ParseState,
} from './types.js';
import {
  storeParsedValues,
  storeRawValues,
  storeSwitch,
} from './values.js';

function promptValue(
  state: ParseState,
  path: readonly string[],
  argument: ArgumentDefinition,
): string | undefined {
  return state.session.promptValues?.[`${path.join('\u0000')}:${argument.name}`];
}

function inheritedArgumentDefinitions(
  inheritedGlobals: readonly GlobalBinding[],
): readonly ArgumentDefinition[] {
  return inheritedGlobals.map(({ argument }) => argument);
}

export function parseLongOption(
  definition: CommandDefinition,
  cursor: ArgvCursor,
  index: number,
  token: string,
  path: readonly string[],
  state: ParseState,
  inheritedGlobals: readonly GlobalBinding[],
): void {
  const { name, inlineValue } = parseLongOptionToken(token);
  const binding = availableArgumentBindings(definition, state, inheritedGlobals).find(
    ({ argument }) => argumentLongNames(argument).includes(name),
  );
  if (binding === undefined || binding.argument.kind === 'positional') {
    const suggestions = suggestTokenCandidates(
      `--${name}`,
      definition,
      inheritedArgumentDefinitions(inheritedGlobals),
    );
    throw commandError(
      ErrorKind.UnknownArgument,
      `unexpected argument '--${name}'${
        suggestToken(
          `--${name}`,
          definition,
          inheritedArgumentDefinitions(inheritedGlobals),
        )
      }`,
      definition,
      path,
      inheritedArgumentDefinitions(inheritedGlobals),
      {
        tokenIndex: index,
        suggestions,
      },
    );
  }
  const { argument, definition: argumentDefinition } = binding;
  collectDeprecation(
    state.session.warnings,
    'argument',
    argument.name,
    argument.deprecated,
    path,
    argument.name,
  );
  if (argument.aliases.includes(name)) {
    collectDeprecation(
      state.session.warnings,
      'alias',
      name,
      deprecatedAliasMessage(argument.deprecatedAliases, name),
      path,
      argument.name,
    );
  }
  if (argument.kind === 'flag' || argument.kind === 'count') {
    if (inlineValue !== undefined) {
      throw commandError(
        ErrorKind.TooManyValues,
        `argument '--${name}' does not accept a value`,
        definition,
        path,
        inheritedArgumentDefinitions(inheritedGlobals),
        { argumentName: argument.name, tokenIndex: index },
      );
    }
    storeSwitch(
      argument,
      `--${name}`,
      definition,
      path,
      binding.state,
      inheritedArgumentDefinitions(inheritedGlobals),
      argument.negativeLong === name ? false : undefined,
      index,
      argumentDefinition.argsOverrideSelf,
    );
    return;
  }
  parseOptionOccurrence(binding, definition, cursor, index, path, inheritedGlobals, `--${name}`, inlineValue);
}

export function parseShortOptions(
  definition: CommandDefinition,
  cursor: ArgvCursor,
  index: number,
  token: string,
  path: readonly string[],
  state: ParseState,
  inheritedGlobals: readonly GlobalBinding[],
): void {
  const bindings = availableArgumentBindings(definition, state, inheritedGlobals);
  for (const transition of recognizeShortOptions(token, bindings)) {
    if (transition.kind === 'unknown') {
      const short = transition.short;
      const suggestions = suggestTokenCandidates(
        `-${short}`,
        definition,
        inheritedArgumentDefinitions(inheritedGlobals),
      );
      throw commandError(
        ErrorKind.UnknownArgument,
        `unexpected argument '-${short}'${
          suggestToken(
            `-${short}`,
            definition,
            inheritedArgumentDefinitions(inheritedGlobals),
          )
        }`,
        definition,
        path,
        inheritedArgumentDefinitions(inheritedGlobals),
        {
          tokenIndex: index,
          suggestions,
        },
      );
    }
    const binding = transition.resolved;
    const { argument, definition: argumentDefinition } = binding;
    collectDeprecation(
      state.session.warnings,
      'argument',
      argument.name,
      argument.deprecated,
      path,
      argument.name,
    );
    if (transition.kind === 'switch') {
      storeSwitch(
        argument,
        `-${transition.short}`,
        definition,
        path,
        binding.state,
        inheritedArgumentDefinitions(inheritedGlobals),
        undefined,
        index,
        argumentDefinition.argsOverrideSelf,
      );
      continue;
    }
    parseOptionOccurrence(
      binding,
      definition,
      cursor,
      index,
      path,
      inheritedGlobals,
      `-${transition.short}`,
      transition.value,
    );
    return;
  }
}

function parseOptionOccurrence(
  binding: GlobalBinding,
  definition: CommandDefinition,
  cursor: ArgvCursor,
  index: number,
  path: readonly string[],
  inheritedGlobals: readonly GlobalBinding[],
  display: string,
  inline: string | undefined,
): void {
  const { argument, state } = binding;
  const inherited = inheritedArgumentDefinitions(inheritedGlobals);
  const overrideSelf = binding.definition.argsOverrideSelf;
  const prompted = promptValue(state, path, argument);
  const missingAttachment = argument.requireEquals && inline === undefined;
  if (missingAttachment && prompted === undefined && !argument.hasDefaultMissingValue) {
    throw missingInputError(
      state,
      ErrorKind.NoEquals,
      display.startsWith('--')
        ? `an equals sign is required for '${display}=<VALUE>'`
        : `an attached value is required for '${display}<VALUE>'`,
      definition,
      path,
      inherited,
      { argumentName: argument.name, tokenIndex: index },
    );
  }
  const { values, valueIndices } = missingAttachment
    ? { values: [], valueIndices: [] }
    : consumeOptionValues(state, argument, cursor, index, inline, definition, path, display, inherited, prompted);
  if (values.length === 0 && prompted !== undefined) {
    storeRawValues(argument, [prompted], display, definition, path, state, 'prompt', undefined, undefined, inherited, overrideSelf);
  } else if (values.length === 0 && argument.hasDefaultMissingValue) {
    storeParsedValues(argument, [argument.defaultMissingValue], display, definition, path, state, 'cli', index, inherited, overrideSelf);
  } else {
    storeRawValues(argument, values, display, definition, path, state, 'cli', valueIndices, index, inherited, overrideSelf, inline);
  }
}

interface ConsumedOptionValues {
  readonly values: readonly string[];
  readonly valueIndices: readonly number[];
}

export const nextValueIndex = new WeakMap<Error, number>();

function consumeOptionValues(
  state: ParseState,
  argument: ArgumentDefinition,
  cursor: ArgvCursor,
  optionIndex: number,
  inlineValue: string | undefined,
  definition: CommandDefinition,
  path: readonly string[],
  display: string,
  inheritedArguments: readonly ArgumentDefinition[],
  prompted: string | undefined,
): ConsumedOptionValues {
  const values: string[] = [];
  const valueIndices: number[] = [];
  const isSubcommand = (word: string, index: number): boolean =>
    resolveSubcommandWithArguments(
      definition,
      word,
      path,
      inheritedArguments,
      index,
      argument.sensitive,
    ) !== undefined;

  const append = (parts: readonly string[], rawIndex: number): void => {
    const delimiterCanExpandSingle = argument.repeatable && argument.maxValues === 1;
    if (
      !delimiterCanExpandSingle
      && argument.maxValues !== null
      && values.length + parts.length > argument.maxValues
    ) {
      throw commandError(
        ErrorKind.TooManyValues,
        `argument '${display}' accepts at most ${argument.maxValues} value(s)`,
        definition,
        path,
        inheritedArguments,
        {
          argumentName: argument.name,
          tokenIndex: rawIndex,
        },
      );
    }
    values.push(...parts);
    valueIndices.push(...parts.map(() => rawIndex));
  };

  cursor.readOption(argument, inlineValue, isSubcommand, append);

  if (values.length < argument.minValues && prompted === undefined) {
    const error = missingInputError(
      state,
      ErrorKind.TooFewValues,
      `argument '${display}' requires at least ${argument.minValues} value(s)`,
      definition,
      path,
      inheritedArguments,
      {
        argumentName: argument.name,
        tokenIndex: optionIndex,
      },
    );
    nextValueIndex.set(error, (valueIndices.at(-1) ?? optionIndex) + 1);
    throw error;
  }
  return { values, valueIndices };
}
