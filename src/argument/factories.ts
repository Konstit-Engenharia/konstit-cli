import {
  parsers,
  type ValueParser,
} from '../parser/index.js';
import type {
  CheckedOptionKeys,
  CheckedOptionOptions,
  CheckedPositionalOptions,
  CheckedShort,
  CheckedValueOptions,
  ConfiguredCardinality,
  ConfiguredGlobal,
  ConfiguredValueOutput,
  CountOptions,
  FlagOptions,
  OptionOptions,
  OptionSettings,
  PositionalOptions,
  PositionalSettings,
  RuntimeOptionOptions,
  RuntimeValueOptions,
  ValueCountRange,
} from './options.js';
import {
  applyNamedArgumentOptions,
  applyValueArgumentOptions,
  ArgumentAction,
  baseDefinition,
  configuredArgument,
  copyDefinition,
  validateArgumentOptionKeys,
} from './runtime.js';
import type {
  ArgumentType,
  RequiredArgumentFromOptions,
  RequiredWithoutSubcommandFromOptions,
  TrailingPositionalFromOptions,
} from './types.js';

// A number | range context hides min and max documentation on inline ranges.
type CountSetting<Options> = Options extends { readonly numArgs: ValueCountRange; } ? ValueCountRange : number | ValueCountRange;
type InferredRange<Range> = { [Key in keyof Range]: Range[Key]; };

// TypeScript 7 reads hover docs from the contextual settings. Map the supplied keys separately
// to retain literal inference, and distribute over unions so each options shape is checked.
type ArgumentSettings<Settings, Options> =
  & (Options extends Settings ? Settings : Options)
  & { [Key in keyof Options]: Key extends 'numArgs' ? InferredRange<Options[Key]> : Options[Key]; };

/**
 * Creates a named option that accepts one string value.
 *
 * @param {Name} name - Canonical name.
 * @returns {ArgumentType} Option declaration for the command builder.
 */
export function option<const Name extends string>(
  name: Name,
): ArgumentType<Name, string, string | undefined, 'option', 'one', false>;
/**
 * Creates a named option that accepts one value converted by the supplied parser.
 *
 * @param {Name} name - Canonical name.
 * @param {ValueParser<Value>} parser - Parser for individual values.
 * @returns {ArgumentType} Option declaration for the command builder.
 */
export function option<const Name extends string, Value>(
  name: Name,
  parser: ValueParser<Value>,
): ArgumentType<Name, Value, Value | undefined, 'option', 'one', false>;
/**
 * Creates a named option with a value parser and settings for spelling, arity, and defaults.
 *
 * @param {Name} name - Canonical name.
 * @param {ValueParser<Value>} parser - Parser for individual values.
 * @param {Options} options - Option spellings and value settings.
 * @returns {ArgumentType} Option declaration for the command builder.
 */
export function option<
  const Name extends string,
  Value,
  const Options extends OptionOptions<NoInfer<Value>>,
>(
  name: Name,
  parser: ValueParser<Value>,
  options:
    & ArgumentSettings<OptionSettings<NoInfer<Value>, CountSetting<Options>>, Options>
    & CheckedShort<Options>
    & CheckedValueOptions<Value, Options>
    & CheckedOptionOptions<Value, Options>
    & CheckedOptionKeys<Options, OptionOptions<Value>, 'option'>,
):
  & ArgumentType<
    Name,
    Value,
    ConfiguredValueOutput<Value, Options>,
    'option',
    ConfiguredCardinality<Options>,
    ConfiguredGlobal<Options>
  >
  & RequiredArgumentFromOptions<Options>
  & RequiredWithoutSubcommandFromOptions<Value, Options>;
export function option(
  name: string,
  parser: ValueParser<unknown> = parsers.string,
  options: RuntimeOptionOptions<unknown> = {},
): ArgumentType {
  validateArgumentOptionKeys('option', options);
  let definition = applyNamedArgumentOptions(
    baseDefinition(name, 'option', parser),
    options,
  );
  definition = applyValueArgumentOptions(definition, options);
  if (options.prompt !== undefined) {
    if (options.prompt !== false && (definition.repeatable || definition.maxValues !== 1)) {
      throw new TypeError('Prompted options must accept one scalar value');
    }
    definition = copyDefinition(definition, { prompt: options.prompt });
  }
  return configuredArgument(definition);
}

/**
 * Creates a positional that accepts one string. Positionals are consumed in declaration order.
 *
 * @param {Name} name - Canonical name.
 * @returns {ArgumentType} Positional declaration for the command builder.
 */
export function positional<const Name extends string>(
  name: Name,
): ArgumentType<Name, string, string | undefined, 'positional', 'one', false>;
/**
 * Creates a positional that accepts one value converted by the supplied parser.
 *
 * @param {Name} name - Canonical name.
 * @param {ValueParser<Value>} parser - Parser for individual values.
 * @returns {ArgumentType} Positional declaration for the command builder.
 */
export function positional<const Name extends string, Value>(
  name: Name,
  parser: ValueParser<Value>,
): ArgumentType<Name, Value, Value | undefined, 'positional', 'one', false>;
/**
 * Creates a positional with a value parser and settings for arity, defaults, and trailing tokens.
 *
 * @param {Name} name - Canonical name.
 * @param {ValueParser<Value>} parser - Parser for individual values.
 * @param {Options} options - Positional value settings.
 * @returns {ArgumentType} Positional declaration for the command builder.
 */
export function positional<
  const Name extends string,
  Value,
  const Options extends PositionalOptions<NoInfer<Value>>,
>(
  name: Name,
  parser: ValueParser<Value>,
  options:
    & ArgumentSettings<PositionalSettings<NoInfer<Value>, CountSetting<Options>>, Options>
    & CheckedValueOptions<Value, Options>
    & CheckedPositionalOptions<Options>
    & CheckedOptionKeys<Options, PositionalOptions<Value>, 'positional'>,
):
  & ArgumentType<
    Name,
    Value,
    ConfiguredValueOutput<Value, Options>,
    'positional',
    ConfiguredCardinality<Options>,
    false
  >
  & RequiredArgumentFromOptions<Options>
  & RequiredWithoutSubcommandFromOptions<Value, Options>
  & TrailingPositionalFromOptions<Options>;
export function positional(
  name: string,
  parser: ValueParser<unknown> = parsers.string,
  options: RuntimeValueOptions<unknown> = {},
): ArgumentType {
  return configuredArgument(
    applyValueArgumentOptions(
      baseDefinition(name, 'positional', parser),
      options,
    ),
  );
}

/**
 * Creates a boolean switch. An absent flag is false.
 *
 * @param {Name} name - Canonical name.
 * @returns {ArgumentType} Boolean switch declaration.
 */
export function flag<const Name extends string>(
  name: Name,
): ArgumentType<Name, boolean, boolean, 'flag', 'one', false>;
/**
 * Creates a boolean switch with configurable spellings, polarity, and scope.
 *
 * @param {Name} name - Canonical name.
 * @param {Options} options - Switch spellings and behavior.
 * @returns {ArgumentType} Boolean switch declaration.
 */
export function flag<
  const Name extends string,
  const Options extends FlagOptions,
>(
  name: Name,
  options:
    & ArgumentSettings<FlagOptions, Options>
    & CheckedShort<Options>
    & CheckedOptionKeys<Options, FlagOptions, 'flag'>,
): ArgumentType<Name, boolean, boolean, 'flag', 'one', ConfiguredGlobal<Options>>;
export function flag(
  name: string,
  options: FlagOptions = {},
): ArgumentType {
  validateArgumentOptionKeys('flag', options);
  let definition = applyNamedArgumentOptions(
    baseDefinition(name, 'flag'),
    options,
  );
  if (options.negated === true) {
    definition = copyDefinition(definition, {
      action: ArgumentAction.SetFalse,
      defaultValue: true,
    });
  }
  return configuredArgument(definition);
}

/**
 * Creates global --name and --no-name switches with automatic color detection.
 *
 * @param {Name} name - Canonical name.
 * @returns {ArgumentType} Global color preference declaration.
 */
export function colorFlag<const Name extends string>(
  name: Name,
): ArgumentType<Name, boolean, boolean, 'flag', 'one', true>;
export function colorFlag(name: string): ArgumentType {
  const definition = baseDefinition(name, 'flag');
  return configuredArgument(copyDefinition(definition, {
    color: true,
    negativeLong: `no-${name.replaceAll('_', '-')}`,
    global: true,
    env: 'NO_COLOR',
    help: 'Enable or disable color output',
  }));
}

/**
 * Creates an occurrence counter, such as -vvv. An absent counter is zero.
 *
 * @param {Name} name - Canonical name.
 * @returns {ArgumentType} Counter declaration.
 */
export function count<const Name extends string>(
  name: Name,
): ArgumentType<Name, number, number, 'count', 'one', false>;
/**
 * Creates an occurrence counter with configurable spellings and scope.
 *
 * @param {Name} name - Canonical name.
 * @param {Options} options - Counter spellings and scope.
 * @returns {ArgumentType} Counter declaration.
 */
export function count<
  const Name extends string,
  const Options extends CountOptions,
>(
  name: Name,
  options:
    & Options
    & CheckedShort<Options>
    & CheckedOptionKeys<Options, CountOptions, 'count'>,
): ArgumentType<Name, number, number, 'count', 'one', ConfiguredGlobal<Options>>;
export function count(
  name: string,
  options: CountOptions = {},
): ArgumentType {
  validateArgumentOptionKeys('count', options);
  return configuredArgument(
    applyNamedArgumentOptions(baseDefinition(name, 'count'), options),
  );
}
