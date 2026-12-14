import { parserCompletionCandidates } from './completions.js';
import {
  createValueParser,
  validateValueParser,
  type ValueParser,
} from './core.js';

/** One-based list or tuple position, or side of a pair, ordered from outermost to innermost. */
export type ValuePathSegment = number | 'key' | 'value';

/** Settings for a fixed sequence of fields in a single argument. */
export interface TupleParserOptions {
  /** Literal separator between fields. Defaults to ",". */
  readonly separator?: string;
}

/** Settings for a pair contained in a single argument. */
export interface PairParserOptions {
  /** Literal separator between key and value. Defaults to "=". */
  readonly separator?: string;
}

/** Settings for a non-empty list contained in a single argument. */
export interface ListParserOptions {
  /** Literal separator between items. Defaults to ",". */
  readonly separator?: string;
  /** Maximum number of items in this list, independent of option arity. */
  readonly maxItems?: number;
}

export function formatValueLocation(path: readonly ValuePathSegment[], occurrence?: number): string {
  const parts = path.map((part) => typeof part === 'number' ? `item ${part}` : part);
  if (occurrence !== undefined) {
    parts.unshift(`occurrence ${occurrence}`);
  }
  return parts.length === 0 ? '' : ` (${parts.join(', ')})`;
}

export class CompoundValueError extends Error {
  readonly valuePath: readonly ValuePathSegment[];
  readonly detail: string;

  constructor(segment: ValuePathSegment | undefined, cause: unknown) {
    const path: ValuePathSegment[] = segment === undefined ? [] : [segment];
    if (cause instanceof CompoundValueError) {
      path.push(...cause.valuePath);
    }
    const detail = cause instanceof CompoundValueError ? cause.detail : cause instanceof Error ? cause.message : String(cause);
    super(detail + formatValueLocation(path));
    this.valuePath = Object.freeze(path);
    this.detail = detail;
  }
}

function separatorFor(options: ListParserOptions | PairParserOptions | TupleParserOptions, kind: 'list' | 'pair' | 'tuple'): string {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Parser options must be an object');
  }
  const unsupported = Object.keys(options).find((key) => key !== 'separator' && !(kind === 'list' && key === 'maxItems'));
  if (unsupported !== undefined) {
    throw new TypeError(`Unknown ${kind} parser option '${unsupported}'`);
  }
  const { separator = kind === 'pair' ? '=' : ',' } = options;
  if (typeof separator !== 'string' || separator.length === 0) {
    throw new TypeError('A separator must be a non-empty string');
  }
  return separator;
}

function parsePart<Value>(parser: ValueParser<Value>, input: string, segment: ValuePathSegment, allowEmpty = true): Value {
  try {
    if (!allowEmpty && input === '') {
      throw new Error('expected a non-empty list item');
    }
    const value = parser.parse(input);
    if (value === undefined) {
      throw new TypeError('a value parser returned undefined');
    }
    return value;
  } catch (cause) {
    throw new CompoundValueError(segment, cause);
  }
}

export function listParser<Value>(
  item: ValueParser<Value>,
  options: ListParserOptions = {},
): ValueParser<readonly [Value, ...Value[]]> {
  validateValueParser(item);
  const separator = separatorFor(options, 'list');
  const { maxItems } = options;
  if (maxItems !== undefined && (!Number.isSafeInteger(maxItems) || maxItems < 1)) {
    throw new RangeError('maxItems must be a positive safe integer');
  }
  return createValueParser(
    'list',
    (input) => {
      let end = input.indexOf(separator);
      const first = end === -1 ? input : input.slice(0, end);
      const items: [Value, ...Value[]] = [parsePart(item, first, 1, false)];
      while (end !== -1) {
        const position = items.length + 1;
        if (maxItems !== undefined && position > maxItems) {
          throw new CompoundValueError(position, `expected at most ${maxItems} ${maxItems === 1 ? 'item' : 'items'}`);
        }
        const start = end + separator.length;
        end = input.indexOf(separator, start);
        items.push(parsePart(item, input.slice(start, end === -1 ? undefined : end), position, false));
      }
      return Object.freeze(items);
    },
    {},
    { compound: { kind: 'list', separator, item, maxItems } },
  );
}

export function pairParser<Key, Value>(
  key: ValueParser<Key>,
  value: ValueParser<Value>,
  options: PairParserOptions = {},
): ValueParser<{ readonly key: Key; readonly value: Value; }> {
  validateValueParser(key);
  validateValueParser(value);
  const separator = separatorFor(options, 'pair');
  return createValueParser(
    `key${separator}value`,
    (input) => {
      const split = input.indexOf(separator);
      if (split < 1) {
        throw new CompoundValueError(split === 0 ? 'key' : undefined, `expected KEY${separator}VALUE with a non-empty key`);
      }
      return Object.freeze({
        key: parsePart(key, input.slice(0, split), 'key'),
        value: parsePart(value, input.slice(split + separator.length), 'value'),
      });
    },
    {},
    { compound: { kind: 'pair', separator, key, value } },
  );
}

type Parser = ValueParser<unknown>;
type ParsedValue<Member extends Parser> = Exclude<ReturnType<Member['parse']>, undefined>;
type ParsedTuple<Fields extends readonly Parser[]> = { readonly [Index in keyof Fields]: ParsedValue<Fields[Index]>; };

export function tupleParser<const Fields extends readonly [Parser, ...Parser[]]>(
  fields: Fields,
  options: TupleParserOptions = {},
): ValueParser<ParsedTuple<Fields>> {
  if (!Array.isArray(fields) || fields.length === 0) {
    throw new TypeError('A tuple requires a non-empty array of parsers');
  }
  const members = Object.freeze([...fields]);
  for (const member of members) {
    validateValueParser(member);
  }
  const separator = separatorFor(options, 'tuple');
  return createValueParser(
    members.map(({ label }) => label).join(separator),
    (input) => {
      // Bound splitting by the schema size and check arity before invoking user parsers.
      const parts = input.split(separator, members.length + 1);
      if (parts.length !== members.length) {
        const position = Math.min(parts.length, members.length) + 1;
        throw new CompoundValueError(position, `expected exactly ${members.length} tuple ${members.length === 1 ? 'field' : 'fields'}`);
      }
      const values = members.map((member, index) => parsePart(member, parts[index] as string, index + 1));
      return Object.freeze(values) as ParsedTuple<Fields>;
    },
    {},
    { compound: { kind: 'tuple', fields: members, separator } },
  );
}

export function unionParser<const Alternatives extends readonly [Parser, Parser, ...Parser[]]>(
  ...alternatives: Alternatives
): ValueParser<ParsedValue<Alternatives[number]>> {
  if (alternatives.length < 2) {
    throw new TypeError('A union requires at least two parsers');
  }
  for (const alternative of alternatives) {
    validateValueParser(alternative);
  }
  const labels = [...new Set(alternatives.map(({ label }) => label))];
  const completions = [...new Set(alternatives.flatMap((parser) => parserCompletionCandidates(parser).map(({ value }) => value)))];
  return createValueParser(
    labels.join('|'),
    (input) => {
      for (const alternative of alternatives) {
        try {
          const value = alternative.parse(input);
          if (value !== undefined) {
            return value as ParsedValue<Alternatives[number]>;
          }
        } catch {
          // An alternative may echo raw input. Report only the declared labels if all fail.
        }
      }
      throw new Error(`expected one of: ${labels.join(', ')}`);
    },
    completions.length === 0 ? {} : { completions },
    { compound: { kind: 'union', alternatives: Object.freeze(alternatives) } },
  );
}
