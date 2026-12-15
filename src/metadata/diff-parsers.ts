import type { ParserMetadata } from './types.js';

import {
  aliasesRemoved,
  defaultsChanged,
  type Report,
} from './changes.js';

interface Location {
  readonly argumentName: string;
  readonly parserPath?: readonly (string | number)[];
}

function nested(location: Location, ...parts: (string | number)[]): Location {
  return { argumentName: location.argumentName, parserPath: Object.freeze([...(location.parserPath ?? []), ...parts]) };
}

function diffFields(previous: ParserMetadata, current: ParserMetadata, location: Location, report: Report): void {
  const normalize = (name: string) => (current.ignoreCase ? name.toLowerCase() : name);
  const fields = new Map(
    current.fields?.flatMap((field) => [field.name, ...field.aliases].map((name) => [normalize(name), field] as const)),
  );
  const required = new Set(
    previous.fields?.filter((field) => field.required).map((field) => fields.get(normalize(field.name))),
  );
  for (const field of previous.fields ?? []) {
    const next = fields.get(normalize(field.name));
    const path = nested(location, 'fields', field.name);
    if (!next) {
      report({ ...path, kind: 'field-removed', message: `Removed field '${field.name}'` });
      continue;
    }
    aliasesRemoved(field.aliases, (alias) => fields.get(normalize(alias)) === next, report, path);
    if (defaultsChanged(field, next)) {
      report({
        ...path,
        kind: 'default-changed',
        defaultKind: 'value',
        message: `Changed default for field '${field.name}'`,
      });
    }
    diffParsers(field.parser, next.parser, path, report);
  }
  for (const field of current.fields ?? []) {
    if (field.required && !required.has(field)) {
      report({
        ...nested(location, 'fields', field.name),
        kind: 'field-required',
        message: `Field '${field.name}' is now required`,
      });
    }
  }
}

// Union branches share one input. A spelling can move between alternatives without disappearing.
function branches(parser: ParserMetadata, path: Location): readonly { parser: ParserMetadata; path: Location; }[] {
  return (
    parser.alternatives?.flatMap((child, index) => branches(child, nested(path, 'alternatives', index))) ?? [
      { parser, path },
    ]
  );
}

export function diffParsers(
  previous: ParserMetadata,
  current: ParserMetadata,
  location: Location,
  report: Report,
): void {
  const before = branches(previous, location);
  const after = branches(current, location).map(({ parser }) => parser);
  const exact = new Set<string>();
  const folded = new Set<string>();
  for (const parser of after) {
    for (const choice of parser.choices ?? []) {
      for (const name of [choice.value, ...(choice.aliases ?? [])]) {
        if (parser.ignoreCase) {
          folded.add(name.toLowerCase());
        } else {
          exact.add(name);
        }
      }
    }
  }
  const accepts = (name: string) => exact.has(name) || folded.has(name.toLowerCase());
  const seen = new Set<string>();
  const matching = Map.groupBy(after, (parser) => parser.kind);
  for (const { parser, path } of before) {
    for (const { value, aliases } of parser.choices ?? []) {
      if (!accepts(value) && !seen.has(value)) {
        report({ ...path, kind: 'choice-removed', choice: value, message: `Removed choice '${value}'` });
        seen.add(value);
      }
      aliasesRemoved(aliases ?? [], accepts, report, path);
    }
    const next = matching.get(parser.kind)?.shift();
    if (!next) {
      continue;
    }
    if (parser.fields && next.fields) {
      diffFields(parser, next, path, report);
    }
    for (const key of ['item', 'key', 'value'] as const) {
      if (parser[key] && next[key]) {
        diffParsers(parser[key], next[key], nested(path, key), report);
      }
    }
    for (const [position, item,] of (parser.items ?? []).entries()) {
      const other = next.items?.[position];
      if (other) {
        diffParsers(item, other, nested(path, 'items', position), report);
      }
    }
  }
}
