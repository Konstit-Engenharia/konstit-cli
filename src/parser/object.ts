import {
  CompoundValueError,
  parsePart,
  separatorFor,
} from './compound.js';
import {
  createValueParser,
  validateValueParser,
  type ValueParser,
} from './core.js';

/** Settings for named fields within one argument. */
export interface ObjectParserOptions {
  /** Literal separator between fields. Defaults to ",". */
  readonly separator?: string;
  /** Literal separator between each name and its value. Defaults to "=". */
  readonly keyValueSeparator?: string;
  /** Match field names and aliases case-insensitively while preserving the declared field names. */
  readonly ignoreCase?: boolean;
}

/** A field descriptor. Defaults are already parsed values. */
export type ObjectField<Value> =
  & {
    /** Converts the field's raw text to its output value. */
    readonly parser: ValueParser<Value>;
    /** Alternative input names for the same field. */
    readonly aliases?: readonly string[];
    /** Description shown alongside the field name in dynamic completions. */
    readonly describe?: string;
  }
  & (
    | {
      /** Require this field in the input. Defaults to true when no default is supplied. */
      readonly required?: boolean;
      /** A required field cannot have a default. */
      readonly default?: never;
    }
    | {
      /** Fields with a default may be omitted. */
      readonly required?: false;
      /** Already parsed value returned when the field is omitted. */
      readonly default: Exclude<Value, undefined>;
    }
  );

type Field = ValueParser<unknown> | ObjectField<unknown>;
type Shape = Readonly<Record<string, Field>>;
type FieldValue<F> = F extends ValueParser<infer V> ? Exclude<V, undefined>
  : F extends { readonly parser: ValueParser<infer V>; } ? Exclude<V, undefined>
  : never;

// Infer the parser before checking its default so the default cannot widen the field type.
type CheckedField<F> = F extends ValueParser<unknown> ? F
  : F extends { readonly default: undefined; } ? never
  : Exclude<keyof F, keyof ObjectField<unknown>> extends never ? ObjectField<FieldValue<F>>
  : never;

type OptionalField<F> = F extends ValueParser<unknown> | { readonly default: unknown; } ? false
  : 'required' extends keyof F ? false extends F['required'] ? true
    : false
  : false;
type ParsedFields<S extends Shape> =
  & {
    readonly [K in keyof S as true extends OptionalField<S[K]> ? never : K]: FieldValue<S[K]>;
  }
  & {
    readonly [K in keyof S as true extends OptionalField<S[K]> ? K : never]?: FieldValue<S[K]>;
  };
type ParsedObject<S extends Shape> = { [K in keyof ParsedFields<S>]: ParsedFields<S>[K]; };

interface Member {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly describe: string | undefined;
  readonly parser: ValueParser<unknown>;
  readonly required: boolean;
  readonly fallback: unknown;
}

export interface ObjectSchema extends Required<ObjectParserOptions> {
  readonly kind: 'object';
  readonly fields: readonly Member[];
  readonly lookup: ReadonlyMap<string, Member>;
}

function memberFor(name: string, field: Field): Member {
  if (field === null || typeof field !== 'object' || !('parser' in field)) {
    validateValueParser(field);
    return { name, aliases: [], describe: undefined, parser: field, required: true, fallback: undefined };
  }
  const unsupported = Object.keys(field).find(
    (key) => !['parser', 'required', 'default', 'aliases', 'describe'].includes(key),
  );
  if (unsupported !== undefined) {
    throw new TypeError(`Unknown option '${unsupported}' for object field '${name}'`);
  }
  const { parser, required, aliases = [], describe } = field;
  validateValueParser(parser);
  if (!Array.isArray(aliases)) {
    throw new TypeError(`Object field '${name}' aliases must be an array of strings`);
  }
  if (describe !== undefined && typeof describe !== 'string') {
    throw new TypeError(`Object field '${name}' description must be a string`);
  }
  if (required !== undefined && typeof required !== 'boolean') {
    throw new TypeError(`Object field '${name}' requires a boolean 'required' option`);
  }
  const hasDefault = Object.hasOwn(field, 'default');
  if (hasDefault && (required === true || field.default === undefined)) {
    throw new TypeError(
      `Object field '${name}' cannot have an undefined default or combine a default with required: true`,
    );
  }
  return {
    name,
    aliases: [...aliases],
    describe,
    parser,
    required: required ?? !hasDefault,
    fallback: hasDefault ? field.default : undefined,
  };
}

export function objectMember(schema: ObjectSchema, name: string): Member | undefined {
  return schema.lookup.get(schema.ignoreCase ? name.toLowerCase() : name);
}

// Completion validates the finished field names without running any value parsers.
export function scanObject(schema: ObjectSchema, input: string, partial: boolean) {
  const { fields, separator, keyValueSeparator } = schema;
  // An extra entry must be unknown or duplicated, so splitting can stop there.
  const entries = input === '' ? [] : input.split(separator, fields.length + 1);
  const current = partial ? (entries.pop() ?? '') : '';
  const supplied = new Map<Member, string>();
  for (const entry of entries) {
    const split = entry.indexOf(keyValueSeparator);
    if (split < 1) {
      throw new CompoundValueError(
        supplied.size + 1,
        `expected FIELD${keyValueSeparator}VALUE with a non-empty field name`,
      );
    }
    const name = entry.slice(0, split);
    const member = objectMember(schema, name);
    if (member === undefined) {
      throw new CompoundValueError(supplied.size + 1, `unknown object field ${JSON.stringify(name)}`);
    }
    if (supplied.has(member)) {
      throw new CompoundValueError(member.name, 'duplicate object field');
    }
    supplied.set(member, entry.slice(split + keyValueSeparator.length));
  }
  return { supplied, current };
}

export function objectParser<const S extends Shape>(
  shape: S & (keyof S extends never ? never : { [K in keyof S]: K extends string ? CheckedField<S[K]> : never; }),
  options: ObjectParserOptions = {},
): ValueParser<ParsedObject<S>> {
  const separator = separatorFor(options, 'object');
  const { keyValueSeparator = '=', ignoreCase = false } = options;
  if (typeof keyValueSeparator !== 'string' || !keyValueSeparator || keyValueSeparator.includes(separator)) {
    throw new TypeError('keyValueSeparator must be a non-empty string that does not contain the field separator');
  }
  if (typeof ignoreCase !== 'boolean') {
    throw new TypeError('Object parser ignoreCase must be a boolean');
  }
  if (
    shape === null
    || typeof shape !== 'object'
    || Array.isArray(shape)
    || Object.keys(shape).length === 0
    || Object.getOwnPropertySymbols(shape).length
  ) {
    throw new TypeError('An object parser requires a non-empty shape with string field names');
  }
  const fields = Object.entries(shape).map(([name, field,]) => memberFor(name, field));
  // Every spelling shares one member for duplicate detection and completion.
  const lookup = new Map<string, Member>();
  for (const member of fields) {
    for (const name of [member.name, ...member.aliases]) {
      if (
        typeof name !== 'string'
        || !name
        || /\p{Cc}/u.test(name)
        || name.includes(separator)
        || name.includes(keyValueSeparator)
      ) {
        throw new TypeError(`Invalid object field name or alias for ${JSON.stringify(member.name)}`);
      }
      const key = ignoreCase ? name.toLowerCase() : name;
      if (lookup.has(key)) {
        throw new TypeError(`Ambiguous object field name or alias '${name}'`);
      }
      lookup.set(key, member);
    }
  }
  const schema: ObjectSchema = { kind: 'object', separator, keyValueSeparator, ignoreCase, fields, lookup };
  return createValueParser(
    'object',
    (input) => {
      const { supplied } = scanObject(schema, input, false);
      const output: Record<string, unknown> = Object.create(null);
      for (const member of fields) {
        const raw = supplied.get(member);
        if (raw !== undefined) {
          output[member.name] = parsePart(member.parser, raw, member.name);
        } else if (member.required) {
          throw new CompoundValueError(member.name, 'missing required object field');
        } else if (member.fallback !== undefined) {
          output[member.name] = member.fallback;
        }
      }
      return Object.freeze(output) as ParsedObject<S>;
    },
    {},
    { compound: schema },
  );
}
