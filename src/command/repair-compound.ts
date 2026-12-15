import type { ArgumentDefinition } from '../argument/types.js';
import type { ValuePathSegment } from '../parser/compound.js';
import type { InputSite } from './repair-inputs.js';
import type { RepairInput } from './repair.js';

import { parsers } from '../parser/builtins.js';
import { parserCompletionCandidates } from '../parser/completions.js';
import {
  compoundOf,
  type CompoundParser,
  type ValueParser,
} from '../parser/core.js';
import {
  objectMember,
  type ObjectSchema,
} from '../parser/object.js';
import {
  mergeRanked,
  rankSpellings,
  type Spelling,
} from './repair-spelling.js';

type Parser = ValueParser<unknown>;

// keyValue has the same input grammar as a pair but exposes no compound metadata.
export function repairSchema(parser: Parser): CompoundParser | undefined {
  return parser === parsers.keyValue
    ? { kind: 'pair', key: parsers.string, value: parsers.string, separator: '=' }
    : compoundOf(parser);
}

type Path = readonly ValuePathSegment[];
interface Field {
  readonly parser: Parser;
  readonly path: Path;
  readonly separators: readonly string[];
  readonly choices: readonly Spelling[];
}

// Literal pieces keep the user's spelling. Only unresolved leaves participate
// in the product of choices, which is consumed lazily by the repair search.
interface Plan {
  readonly pieces: (string | Field)[];
  readonly fields: Field[];
  distance: number;
}

function accepts(parser: Parser, raw: string): boolean {
  try {
    return parser.parse(raw) !== undefined;
  } catch {
    return false;
  }
}

function objectParts(
  plan: Plan,
  schema: ObjectSchema,
  raw: string | undefined,
  path: Path,
  separators: readonly string[],
): boolean {
  const { fields, separator, keyValueSeparator } = schema;
  const supplied = new Set<string>();
  const entries = raw ? raw.split(separator, fields.length + 1) : [];
  const add = (name: string, value?: string) => {
    let member = objectMember(schema, name);
    if (!member && name) {
      const [match,] = rankSpellings(
        name,
        fields.map((field) => field.name),
        true,
      );
      if (!match) {
        return false;
      }
      plan.distance += match.distance;
      name = match.value;
      member = objectMember(schema, name)!;
    }
    if (!member || supplied.has(member.name)) {
      return false;
    }
    plan.pieces.push((supplied.size ? separator : '') + name + keyValueSeparator);
    supplied.add(member.name);
    return collect(plan, member.parser, value, [...path, member.name], [...separators, separator]);
  };
  for (const entry of entries) {
    const split = entry.indexOf(keyValueSeparator);
    if (
      !entry
      || !add(
        split < 0 ? entry : entry.slice(0, split),
        split < 0 ? undefined : entry.slice(split + keyValueSeparator.length),
      )
    ) {
      return false;
    }
  }
  return fields.every((field) => !field.required || supplied.has(field.name) || add(field.name));
}

function collect(
  plan: Plan,
  parser: Parser,
  raw: string | undefined,
  path: Path,
  separators: readonly string[],
): boolean {
  const { pieces, fields } = plan;
  if (raw !== undefined && accepts(parser, raw)) {
    pieces.push(raw);
    return true;
  }
  let schema = repairSchema(parser);
  if (schema?.kind === 'union' && !schema.wholeTokenCompletions && raw) {
    // A structural delimiter can identify a single alternative even though
    // the union deliberately omits its individual errors.
    const matches = schema.alternatives
      .map(repairSchema)
      .filter(
        (item) =>
          item
          && !item.wholeTokenCompletions
          && item.kind !== 'union'
          && (raw.includes(item.separator) || ('keyValueSeparator' in item && raw.includes(item.keyValueSeparator))),
      );
    if (matches.length === 1) {
      schema = matches[0];
    }
  }
  if (!schema || schema.wholeTokenCompletions || schema.kind === 'union') {
    if (fields.length === 6) {
      return false;
    }
    const choices = parserCompletionCandidates(parser)
      .map(({ value }) => value)
      .filter((value) => !separators.some((separator) => value.includes(separator)));
    const field = { parser, path, separators, choices: rankSpellings(raw, choices) };
    pieces.push(field);
    fields.push(field);
    return true;
  }
  if (schema.kind === 'object') {
    return objectParts(plan, schema, raw, path, separators);
  }
  const { separator } = schema;
  const nested = [...separators, separator];
  if (schema.kind === 'pair') {
    const split = raw?.indexOf(separator) ?? -1;
    const key = split < 0 ? raw : raw!.slice(0, split);
    const value = split < 0 ? undefined : raw!.slice(split + separator.length);
    if (!collect(plan, schema.key, key || undefined, [...path, 'key'], nested)) {
      return false;
    }
    pieces.push(separator);
    return collect(plan, schema.value, value, [...path, 'value'], separators);
  }
  const limit = schema.kind === 'tuple' ? schema.fields.length : schema.maxItems;
  const parts = raw?.split(separator, limit === undefined || limit >= raw.length ? undefined : limit + 1) ?? [];
  if (limit !== undefined && parts.length > limit) {
    return false;
  }
  const count = schema.kind === 'tuple' ? schema.fields.length : Math.max(1, parts.length);
  for (let i = 0; i < count; i++) {
    if (i) {
      pieces.push(separator);
    }
    const child = schema.kind === 'tuple' ? schema.fields[i]! : schema.item;
    const value = schema.kind === 'tuple' ? parts[i] : parts[i] || undefined;
    if (!collect(plan, child, value, [...path, i + 1], nested)) {
      return false;
    }
  }
  return true;
}

// Each remaining field contributes the same choices to every prefix. Keeping
// only the best prefixes bounds the product without losing a better combination.
function combinations(plan: Plan) {
  let prefixes = [{ distance: plan.distance, values: [] as string[] }];
  for (const { choices } of plan.fields) {
    if (choices.length) {
      const branches = prefixes.map(({ distance, values }) =>
        choices.values().map((choice) => ({ distance: distance + choice.distance, values: [...values, choice.value] }))
      );
      prefixes = mergeRanked(branches).take(64).toArray();
    }
  }
  return prefixes;
}

export function* compoundRepairs(arg: ArgumentDefinition, site: InputSite) {
  const plan: Plan = { pieces: [site.prefix], fields: [], distance: 0 };
  const { pieces } = plan;
  const delimiter = arg.valueDelimiter;
  const parts = delimiter && site.raw !== undefined ? site.raw.split(delimiter) : [site.raw];
  for (const [i, raw,] of parts.entries()) {
    if (i) {
      pieces.push(delimiter!);
    }
    if (!collect(plan, arg.parser!, raw, delimiter ? [i + 1] : [], delimiter ? [delimiter] : [])) {
      return;
    }
  }
  for (const { distance, values } of combinations(plan)) {
    const inputs: RepairInput[] = [];
    let token = '';
    let field = 0;
    for (const piece of pieces) {
      if (typeof piece === 'string') {
        token += piece;
        continue;
      }
      const { choices, path, parser, separators } = piece;
      if (choices.length) {
        token += values[field++];
        continue;
      }
      const name = path.at(-1);
      const placeholder = '<' + (typeof name === 'string' ? name : parser.label).toUpperCase() + '>';
      inputs.push({
        argumentName: arg.name,
        index: site.index,
        prefix: site.prefix,
        placeholder,
        offset: token.length,
        valuePath: path,
        parse(raw) {
          if (separators.some((separator) => raw.includes(separator))) {
            throw new Error('A field cannot contain its enclosing separator');
          }
          return parser.parse(raw);
        },
      });
      token += placeholder;
    }
    yield { type: site.type, index: site.index, token, inputs, distance };
  }
}
