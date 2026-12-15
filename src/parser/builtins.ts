import { statSync } from 'node:fs';

import {
  listParser,
  pairParser,
  recordParser,
  tupleParser,
  unionParser,
} from './compound.js';
import {
  createEnumParser,
  createLiteralParser,
  createValueParser,
  jsonParser,
  mapParser,
  refineParser,
  type EnumCanonicalValues,
  type EnumDefinition,
  type EnumParserOptions,
  type KeyValuePair,
  type PathParserOptions,
  type RangeParserOptions,
  type ValueParser,
  type ValueParserOptions,
} from './core.js';
import {
  byteSizeUnits,
  durationUnits,
  finiteNumber,
  scaledInteger,
} from './numeric.js';
import { objectParser } from './object.js';

// Explicit properties keep JSDoc visible in TypeScript 7 hovers through Object.freeze().
interface BuiltinParsers {
  /** Returns the raw argument text without conversion. */
  readonly string: ValueParser<string>;
  /** Parses a base-10 safe integer. */
  readonly integer: ValueParser<number>;
  /** Parses a finite JavaScript number. */
  readonly float: ValueParser<number>;
  /** Parses a base-10 bigint. */
  readonly bigint: ValueParser<bigint>;
  /** Parses common true and false spellings. */
  readonly boolean: ValueParser<boolean>;
  /** Parses a URL accepted by the JavaScript URL constructor. */
  readonly url: ValueParser<URL>;
  /**
   * Parses a file or directory path as supplied and provides a matching completion hint.
   *
   * @param {PathParserOptions} options - Path completion settings.
   * @returns {ValueParser<string>} Path parser with completion hints.
   */
  readonly path: (options: PathParserOptions) => ValueParser<string>;
  /** Parses a date accepted by the JavaScript Date constructor. */
  readonly date: ValueParser<Date>;
  /** Parses a duration as an integer millisecond count. Unitless values are milliseconds. */
  readonly duration: ValueParser<number>;
  /** Parses an SI or IEC byte size as an integer byte count. Unitless values are bytes. */
  readonly byteSize: ValueParser<number>;
  /**
   * Parses a non-empty list from one argument without consuming adjacent tokens.
   *
   * @param options - Item separator and maximum item count.
   */
  readonly list: typeof listParser;
  /**
   * Parses each side of the first separator independently.
   *
   * @param options - Separator between the key and value.
   */
  readonly pair: typeof pairParser;
  /**
   * Parses a non-empty list of entries into a frozen record with unique string keys.
   *
   * @param options - Entry separator, key-value separator and maximum entry count.
   */
  readonly record: typeof recordParser;
  /**
   * Parses named fields with independent parsers, optional fields and typed defaults.
   *
   * @param options - Field separators and case sensitivity for names and aliases.
   */
  readonly object: typeof objectParser;
  /**
   * Parses a fixed sequence of differently typed fields within one token.
   *
   * @param options - Separator between consecutive fields.
   */
  readonly tuple: typeof tupleParser;
  /** Tries parsers in order and returns the first successful value. */
  readonly union: typeof unionParser;
  /** Parses KEY=VALUE, splitting only at the first equals sign. */
  readonly keyValue: ValueParser<KeyValuePair>;
  /** Validates a schedulable five-field Bun cron expression or nickname. */
  readonly cron: ValueParser<string>;
  /** Validates a CSS color accepted by Bun while preserving its source text. */
  readonly color: ValueParser<string>;
  /** Accepts exactly the string representation of a literal and returns its original type. */
  readonly literal: typeof createLiteralParser;
  /**
   * Creates a parser that accepts one of the supplied enum values or descriptors.
   *
   * @param {Values} values - Allowed choices and their aliases.
   * @param {EnumParserOptions} [options] - Choice matching settings.
   * @returns {ValueParser<EnumCanonicalValues<Values>>} Parser returning canonical choices.
   */
  readonly enum: typeof createEnumParser;
  /**
   * Creates a string parser that requires a regular-expression match.
   *
   * @param {RegExp} expression - Pattern required for a match.
   * @returns {ValueParser<string>} Parser returning the matching input.
   */
  readonly regex: (expression: RegExp) => ValueParser<string>;
  /** Parses JSON and optionally checks its decoded shape with a type guard. */
  readonly json: typeof jsonParser;
  /**
   * Maps a parsed value while preserving raw completion metadata by default.
   *
   * @param options - Completion overrides for the mapped parser.
   */
  readonly map: typeof mapParser;
  /**
   * Refines a parsed value and filters static completions rejected by the predicate.
   *
   * @param options - Completion overrides for the refined parser.
   */
  readonly refine: typeof refineParser;
  /**
   * Creates a parser from a label and conversion callback.
   *
   * @param {string} label - Value label for help and diagnostics.
   * @param {(input: string) => Value} parse - Conversion from raw text.
   * @param {ValueParserOptions} [options] - Parser display and completion settings.
   * @returns {ValueParser<Value>} Parser backed by the conversion callback.
   */
  readonly custom: <Value>(
    label: string,
    parse: (input: string) => Value,
    options?: ValueParserOptions,
  ) => ValueParser<Value>;
  /**
   * Creates a number parser limited to the inclusive range, optionally restricted to safe integers.
   *
   * @param {number} minimum - Inclusive lower bound.
   * @param {number} maximum - Inclusive upper bound.
   * @param {RangeParserOptions} [options] - Numeric validation settings.
   * @returns {ValueParser<number>} Parser enforcing both bounds.
   */
  readonly range: (minimum: number, maximum: number, options?: RangeParserOptions) => ValueParser<number>;
}

/** Built-in value parsers and factories for custom parsing rules. */
export const parsers: BuiltinParsers = Object.freeze({
  string: createValueParser('string', (input) => input),
  integer: createValueParser('integer', (input) => {
    if (!/^[+-]?\d+$/.test(input)) {
      throw new Error('expected an integer');
    }
    const value = Number(input);
    if (!Number.isSafeInteger(value)) {
      throw new Error('integer is outside the safe range');
    }
    return value;
  }),
  float: createValueParser('number', finiteNumber),
  bigint: createValueParser('integer', (input) => {
    if (!/^[+-]?\d+$/.test(input)) {
      throw new Error('expected an integer');
    }
    return BigInt(input);
  }),
  boolean: createValueParser(
    'boolean',
    (input) => {
      switch (input.toLowerCase()) {
        case '1':
        case 'true':
        case 'yes':
        case 'on':
          return true;
        case '0':
        case 'false':
        case 'no':
        case 'off':
          return false;
        default:
          throw new Error('expected true or false');
      }
    },
    { completions: ['true', 'false'] },
  ),
  url: createValueParser('url', (input) => {
    try {
      return new URL(input);
    } catch {
      throw new Error('expected a valid URL');
    }
  }),
  path(options: PathParserOptions): ValueParser<string> {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Path parser options must be an object');
    }
    const { kind, mustExist = false } = options;
    if (kind !== 'file' && kind !== 'directory') {
      throw new TypeError('Path parser option \'kind\' must be \'file\' or \'directory\'');
    }
    if (typeof mustExist !== 'boolean') {
      throw new TypeError('Path parser option \'mustExist\' must be a boolean');
    }
    return createValueParser(
      kind,
      (input) => {
        if (input === '' || input.includes('\0')) {
          throw new Error('expected a non-empty path without null bytes');
        }
        const stats = statSync(input, { throwIfNoEntry: false });
        if (stats === undefined) {
          if (mustExist) {
            throw new Error(`expected an existing ${kind}`);
          }
        } else if (!(kind === 'file' ? stats.isFile() : stats.isDirectory())) {
          throw new Error(`expected a ${kind}`);
        }
        return input;
      },
      { completionHint: kind },
    );
  },
  date: createValueParser('date', (input) => {
    const value = new Date(input);
    if (Number.isNaN(value.getTime())) {
      throw new Error('expected a valid date');
    }
    return value;
  }),
  duration: createValueParser(
    'duration',
    (input) => scaledInteger(input, durationUnits, 'expected a duration such as 500, 500ms, 30s, 5m, 2h, or 1d'),
  ),
  byteSize: createValueParser(
    'bytes',
    (input) => scaledInteger(input, byteSizeUnits, 'expected a byte size such as 512, 512B, 10KB, or 4MiB'),
  ),
  list: listParser,
  pair: pairParser,
  record: recordParser,
  object: objectParser,
  tuple: tupleParser,
  union: unionParser,
  keyValue: createValueParser('key=value', (input): KeyValuePair => {
    const separator = input.indexOf('=');
    if (separator < 1) {
      throw new Error('expected KEY=VALUE with a non-empty key');
    }
    return Object.freeze({
      key: input.slice(0, separator),
      value: input.slice(separator + 1),
    });
  }),
  cron: createValueParser('cron', (input) => {
    let next: Date | null;
    try {
      next = Bun.cron.parse(input, 0, { tz: 'UTC' });
    } catch {
      throw new Error('expected a schedulable Bun cron expression');
    }
    if (next === null) {
      throw new Error('expected a schedulable Bun cron expression');
    }
    return input;
  }),
  color: createValueParser('color', (input) => {
    if (Bun.color(input, 'css') === null) {
      throw new Error('expected a valid CSS color');
    }
    return input;
  }),
  literal: createLiteralParser,
  enum<const Values extends readonly [EnumDefinition, ...EnumDefinition[]]>(
    values: Values,
    options: EnumParserOptions = {},
  ): ValueParser<EnumCanonicalValues<Values>> {
    return createEnumParser(values, options);
  },
  regex(expression: RegExp): ValueParser<string> {
    if (!(expression instanceof RegExp)) {
      throw new TypeError('A regex parser requires a RegExp');
    }
    const matcher: RegExp = structuredClone(expression);
    const label = matcher.toString();
    return createValueParser(label, (input) => {
      matcher.lastIndex = 0;
      if (!matcher.test(input)) {
        throw new Error(`expected value matching ${label}`);
      }
      return input;
    });
  },
  json: jsonParser,
  map: mapParser,
  refine: refineParser,
  custom<Value>(label: string, parse: (input: string) => Value, options: ValueParserOptions = {}): ValueParser<Value> {
    return createValueParser(label, parse, options);
  },
  range(minimum: number, maximum: number, options: RangeParserOptions = {}): ValueParser<number> {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Range parser options must be an object');
    }
    const { integer = false } = options;
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum > maximum) {
      throw new RangeError('A parser range must have finite, ascending bounds');
    }
    if (typeof integer !== 'boolean') {
      throw new TypeError('Range parser option \'integer\' must be a boolean');
    }
    return createValueParser(`${minimum}..${maximum}`, (input) => {
      const value = integer ? parsers.integer.parse(input) : finiteNumber(input);
      if (value < minimum || value > maximum) {
        throw new Error(`expected ${integer ? 'an integer' : 'a number'} from ${minimum} to ${maximum}`);
      }
      return value;
    });
  },
});
