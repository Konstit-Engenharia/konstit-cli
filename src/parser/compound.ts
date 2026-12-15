import { parserCompletionCandidates } from './completions.js';
import {
  createValueParser,
  validateValueParser,
  type ValueParser,
} from './core.js';

/** One-based position, pair side or object field name, ordered from outermost to innermost. */
export type ValuePathSegment = number | string;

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

/** Settings for a non-empty list of key-value entries in a single argument. */
export interface RecordParserOptions extends ListParserOptions {
  /** Literal separator between each key and its value. Defaults to "=". */
  readonly keyValueSeparator?: string;
}

export function formatValueLocation(path: readonly ValuePathSegment[], occurrence?: number): string {
  const parts = path.map((part) => (typeof part === 'number' ? `item ${part}` : part));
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

export function separatorFor(
  options: { readonly separator?: string; },
  kind: 'list' | 'pair' | 'record' | 'tuple' | 'object',
): string {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('Parser options must be an object');
  }
  const unsupported = Object.keys(options).find(
    (key) =>
      key !== 'separator'
      && !((kind === 'list' || kind === 'record') && key === 'maxItems')
      && !((kind === 'record' || kind === 'object') && key === 'keyValueSeparator')
      && !(kind === 'object' && key === 'ignoreCase'),
  );
  if (unsupported !== undefined) {
    throw new TypeError(`Unknown ${kind} parser option '${unsupported}'`);
  }
  const { separator = kind === 'pair' ? '=' : ',' } = options;
  if (typeof separator !== 'string' || separator.length === 0) {
    throw new TypeError('A separator must be a non-empty string');
  }
  return separator;
}

export function parsePart<Value>(
  parser: ValueParser<Value>,
  input: string,
  segment: ValuePathSegment,
  allowEmpty = true,
): Value {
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

function itemLimit({ maxItems }: ListParserOptions): number | undefined {
  if (maxItems !== undefined && (!Number.isSafeInteger(maxItems) || maxItems < 1)) {
    throw new RangeError('maxItems must be a positive safe integer');
  }
  return maxItems;
}

function forEachItem<Value>(
  input: string,
  item: ValueParser<Value>,
  separator: string,
  maxItems: number | undefined,
  visit: (value: Value, position: number) => void,
): void {
  let start = 0;
  for (let position = 1;; position += 1) {
    if (maxItems !== undefined && position > maxItems) {
      throw new CompoundValueError(position, `expected at most ${maxItems} ${maxItems === 1 ? 'item' : 'items'}`);
    }
    const end = input.indexOf(separator, start);
    const raw = input.slice(start, end === -1 ? undefined : end);
    visit(parsePart(item, raw, position, false), position);
    if (end === -1) {
      return;
    }
    start = end + separator.length;
  }
}

export function listParser<Value>(
  item: ValueParser<Value>,
  options: ListParserOptions = {},
): ValueParser<readonly [Value, ...Value[]]> {
  validateValueParser(item);
  const separator = separatorFor(options, 'list');
  const maxItems = itemLimit(options);
  return createValueParser(
    'list',
    (input) => {
      const items: Value[] = [];
      forEachItem(input, item, separator, maxItems, (value) => items.push(value));
      return Object.freeze(items as [Value, ...Value[]]);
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
        throw new CompoundValueError(
          split === 0 ? 'key' : undefined,
          `expected KEY${separator}VALUE with a non-empty key`,
        );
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

export function recordParser<Key extends string, Value>(
  key: ValueParser<Key>,
  value: ValueParser<Value>,
  options: RecordParserOptions = {},
): ValueParser<Readonly<Partial<Record<Key, Value>>>> {
  const separator = separatorFor(options, 'record');
  const { keyValueSeparator = '=' } = options;
  const item = pairParser(key, value, { separator: keyValueSeparator });
  if (keyValueSeparator.includes(separator)) {
    throw new TypeError('keyValueSeparator must not contain the record separator');
  }
  const maxItems = itemLimit(options);
  return createValueParser(
    'record',
    (input) => {
      // User-supplied keys such as "__proto__" must behave like ordinary entries.
      const entries: Partial<Record<Key, Value>> = Object.create(null);
      forEachItem(input, item, separator, maxItems, ({ key, value }, position) => {
        if (typeof key !== 'string' || key.length === 0) {
          throw new CompoundValueError(position, new CompoundValueError('key', 'expected a non-empty string key'));
        }
        if (Object.hasOwn(entries, key)) {
          throw new CompoundValueError(position, new CompoundValueError('key', 'duplicate record key'));
        }
        entries[key] = value;
      });
      return Object.freeze(entries);
    },
    {},
    { compound: { kind: 'record', separator, item, maxItems, key, value, keyValueSeparator } },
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
        throw new CompoundValueError(
          position,
          `expected exactly ${members.length} tuple ${members.length === 1 ? 'field' : 'fields'}`,
        );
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
  const completions = [
    ...new Set(alternatives.flatMap((parser) => parserCompletionCandidates(parser).map(({ value }) => value))),
  ];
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
