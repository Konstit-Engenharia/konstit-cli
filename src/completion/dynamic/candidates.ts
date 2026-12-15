import type {
  DynamicCompletionCandidate,
  DynamicCompletionCandidateInput,
  DynamicCompletionContext,
  DynamicCompletionProvider,
  DynamicCompletionRawValues,
  DynamicCompletionResult,
  DynamicCompletionValues,
  ScanState,
  ValueTarget,
} from './types.js';

import { parserCompletionCandidates } from '../../parser/completions.js';
import {
  compoundOf,
  type CompletionValueHint,
  type CompoundParser,
  type ValueParser,
} from '../../parser/core.js';
import {
  objectMember,
  scanObject,
  type ObjectSchema,
} from '../../parser/object.js';
import {
  builtinOptions,
  defaultOptions,
} from '../default-subcommand.js';
import {
  activeArguments,
  currentPositional,
} from './scan.js';

interface ParserSuggestions {
  readonly current: string;
  readonly candidates: readonly DynamicCompletionCandidate[];
  readonly hint?: CompletionValueHint | undefined;
}

type CompoundSequenceParser = Exclude<CompoundParser, { readonly kind: 'object' | 'union'; }>;

type CompoundCompletionState =
  | { readonly kind: 'invalid'; }
  | { readonly kind: 'pair-key' | 'pair-value' | 'item'; readonly child: ValueParser<unknown>; readonly start: number; }
  | {
    readonly kind: 'record-key';
    readonly child: ValueParser<unknown>;
    readonly start: number;
    readonly used: (key: string) => boolean;
  };

// Only declared spellings can be compared without running application code on unfinished input.
function recordKeyLookup(key: ValueParser<string>, previous: readonly string[]): (raw: string) => boolean {
  const normalize = (raw: string) => (key.ignoreCase ? raw.toLowerCase() : raw);
  const declared = new Map<string, string>();
  for (const choice of key.choices ?? []) {
    declared.set(normalize(choice.value), choice.value);
    for (const alias of choice.aliases ?? []) {
      declared.set(normalize(alias), choice.value);
    }
  }
  // normalizeUnknown receives the original spelling even on case-insensitive enums.
  const canonical = (raw: string) => declared.get(normalize(raw)) ?? raw;
  const used = new Set(previous.map(canonical));
  return (raw) => used.has(canonical(raw));
}

function advanceCompoundState(compound: CompoundSequenceParser, current: string): CompoundCompletionState {
  const { separator } = compound;
  let start = 0;
  let split = current.indexOf(separator);
  if (compound.kind === 'pair') {
    if (split === 0) {
      return { kind: 'invalid' };
    }
    return split === -1
      ? { kind: 'pair-key', child: compound.key, start }
      : { kind: 'pair-value', child: compound.value, start: split + separator.length };
  }

  const limit = compound.kind === 'tuple' ? compound.fields.length : compound.maxItems;
  let index = 0;
  let previousKeys: string[] | undefined;
  while (split !== -1) {
    if ((split === start && compound.kind !== 'tuple') || index + 1 === limit) {
      return { kind: 'invalid' };
    }
    if (compound.kind === 'record') {
      const entry = current.slice(start, split);
      const end = entry.indexOf(compound.keyValueSeparator);
      if (end < 1) {
        return { kind: 'invalid' };
      }
      previousKeys ??= [];
      previousKeys.push(entry.slice(0, end));
    }
    index += 1;
    start = split + separator.length;
    split = current.indexOf(separator, start);
  }

  if (compound.kind === 'record' && previousKeys !== undefined) {
    const used = recordKeyLookup(compound.key, previousKeys);
    const end = current.indexOf(compound.keyValueSeparator, start);
    if (end === -1) {
      return { kind: 'record-key', child: compound.item, start, used };
    }
    if (used(current.slice(start, end))) {
      return { kind: 'invalid' };
    }
  }
  const child = compound.kind === 'tuple' ? (compound.fields[index] as ValueParser<unknown>) : compound.item;
  return { kind: 'item', child, start };
}

function suggestObject(schema: ObjectSchema, input: string, filter: boolean): ParserSuggestions {
  let scanned: ReturnType<typeof scanObject>;
  try {
    scanned = scanObject(schema, input, true);
  } catch {
    return { current: input, candidates: [] };
  }
  const { supplied, current } = scanned;
  const { keyValueSeparator, separator } = schema;
  const split = current.indexOf(keyValueSeparator);
  if (split === -1) {
    const prefix = input.slice(0, input.length - current.length);
    const available = schema.fields
      .filter((member) => !supplied.has(member))
      .map(({ name, describe }) => ({
        value: name + keyValueSeparator,
        ...(describe === undefined ? {} : { description: describe }),
      }));
    return {
      current,
      candidates: filterAndDedupe(available, current, filter, schema.ignoreCase).map((candidate) => ({
        ...candidate,
        value: prefix + candidate.value,
      })),
    };
  }
  const member = objectMember(schema, current.slice(0, split));
  if (member === undefined || supplied.has(member)) {
    return { current, candidates: [] };
  }
  const raw = current.slice(split + keyValueSeparator.length);
  const prefix = input.slice(0, input.length - raw.length);
  const nested = suggestValues(member.parser, raw, filter);
  return {
    current: nested.current,
    candidates: nested.candidates
      .filter(({ value }) => !value.includes(separator))
      .map((candidate) => ({ ...candidate, value: prefix + candidate.value })),
    hint: member.parser.completionHint ?? nested.hint,
  };
}

// Follow the same literal separators as parsing without executing application callbacks.
export function suggestValues(
  parser: ValueParser<unknown> | undefined,
  current: string,
  filter: boolean,
  allowed?: ReadonlySet<string>,
): ParserSuggestions {
  const compound = parser === undefined ? undefined : compoundOf(parser);
  if (compound === undefined || compound.wholeTokenCompletions) {
    const candidates = parserCompletionCandidates(parser);
    return {
      current,
      candidates: filterAndDedupe(
        normalizeCandidates(allowed === undefined ? candidates : candidates.filter(({ value }) => allowed.has(value))),
        current,
        filter,
        parser?.ignoreCase,
      ),
      hint: parser?.completionHint,
    };
  }

  if (compound.kind === 'object') {
    return suggestObject(compound, current, filter);
  }
  if (compound.kind === 'union') {
    // Preserve outer refinements for whole tokens. Component suggestions have their own domains.
    const visible = new Set(parser?.completions?.filter((value) => allowed === undefined || allowed.has(value)));
    const suggestions = compound.alternatives.map((alternative) => suggestValues(alternative, current, filter, visible));
    const hints = new Set(suggestions.map(({ hint }) => hint).filter((hint) => hint !== undefined));
    const fragments = new Set(
      suggestions.filter(({ candidates }) => candidates.length > 0).map((suggestion) => suggestion.current),
    );
    return {
      current: fragments.size === 1 ? ([...fragments][0] as string) : current,
      candidates: filterAndDedupe(
        suggestions.flatMap(({ candidates }) => candidates),
        '',
        false,
      ),
      hint: hints.size === 1 ? [...hints][0] : undefined,
    };
  }

  const state = advanceCompoundState(compound, current);
  if (state.kind === 'invalid') {
    return { current, candidates: [] };
  }
  const nested = suggestValues(state.child, current.slice(state.start), filter);
  const prefix = current.slice(0, state.start);
  return {
    current: nested.current,
    candidates: nested.candidates
      .filter(({ value }) => state.kind !== 'record-key' || !state.used(value))
      .filter(({ value }) => state.kind === 'pair-value' || !value.includes(compound.separator))
      .map((candidate) => ({ ...candidate, value: prefix + candidate.value })),
    hint: state.child.completionHint ?? nested.hint,
  };
}

export async function completeArgument(
  state: ScanState,
  target: ValueTarget,
  argv: readonly string[],
  cursor: number,
  filter: boolean,
): Promise<DynamicCompletionResult> {
  const { argument, outputPrefix } = target;
  const provider = argument.completion;
  let suggestions: ParserSuggestions;
  if (provider === undefined) {
    suggestions = suggestValues(argument.sensitive ? undefined : argument.parser, target.current, filter);
  } else {
    const inputs = await collectProvider(
      provider,
      Object.freeze({
        argv,
        cursor,
        current: target.current,
        commandPath: Object.freeze([...state.active.commandPath]),
        command: state.active.command,
        argument,
        values: freezeValues(state.values),
        rawValues: freezeRawValues(state.rawValues),
      }),
    );
    suggestions = {
      current: target.current,
      candidates: filterAndDedupe(normalizeCandidates(inputs), target.current, filter),
    };
  }
  const candidates = suggestions.candidates.map((candidate) => Object.freeze({ ...candidate, value: outputPrefix + candidate.value }));
  const hint = argument.completionHint ?? argument.parser?.completionHint ?? suggestions.hint;
  return freezeResult({
    candidates,
    commandPath: state.active.commandPath,
    current: suggestions.current,
    argument,
    ...(hint === undefined ? {} : { valueHint: hint }),
  });
}

async function collectProvider(
  provider: DynamicCompletionProvider,
  context: DynamicCompletionContext,
): Promise<readonly DynamicCompletionCandidateInput[]> {
  const result = await provider(context);
  if (typeof result === 'string' || result === null || typeof result !== 'object') {
    throw new TypeError('A completion provider must return an iterable of candidates');
  }
  const candidates: DynamicCompletionCandidateInput[] = [];
  if (Symbol.asyncIterator in result) {
    for await (const candidate of result) {
      candidates.push(candidate);
    }
  } else if (Symbol.iterator in result) {
    for (const candidate of result) {
      candidates.push(candidate);
    }
  } else {
    throw new TypeError('A completion provider must return an iterable of candidates');
  }
  return candidates;
}

function normalizeCandidates(
  candidates: readonly DynamicCompletionCandidateInput[],
): readonly DynamicCompletionCandidate[] {
  return candidates.map((candidate) => {
    const normalized = typeof candidate === 'string' ? { value: candidate } : candidate;
    if (
      normalized.value.length === 0
      || normalized.value.includes('\0')
      || normalized.value.includes('\n')
      || normalized.value.includes('\r')
      || normalized.value.includes('\t')
    ) {
      throw new TypeError('A completion candidate must be a non-empty single-line value without tabs');
    }
    return Object.freeze({
      value: normalized.value,
      ...(normalized.description === undefined ? {} : { description: normalized.description }),
    });
  });
}

export function namedCandidates(state: ScanState): readonly DynamicCompletionCandidate[] {
  const args = activeArguments(state);
  const candidates = args
    .filter(({ hidden, kind }) => !hidden && kind !== 'positional')
    .flatMap((argument) =>
      [
        ...(argument.short === undefined ? [] : [`-${argument.short}`]),
        ...(argument.long === undefined ? [] : [`--${argument.long}`]),
        ...(argument.negativeLong === undefined ? [] : [`--${argument.negativeLong}`]),
        ...argument.aliases.map((alias) => `--${alias}`),
      ].map((value) => ({
        value,
        ...(argument.help === undefined ? {} : { description: argument.help }),
      }))
    );
  return [
    ...candidates,
    ...builtinOptions(state.active.command),
    ...defaultOptions(state.active.command, args, currentPositional(state)).map(({ value, description }) => ({
      value,
      ...(description === undefined ? {} : { description }),
    })),
  ];
}

export function subcommandCandidates(state: ScanState): readonly DynamicCompletionCandidate[] {
  return state.active.command.subcommands
    .filter(({ hidden }) => !hidden)
    .flatMap((child) =>
      [child.name, ...child.aliases.filter(({ visible }) => visible).map(({ name }) => name)].map((value) => ({
        value,
        ...(child.about === undefined ? {} : { description: child.about }),
      }))
    );
}

export function filterAndDedupe(
  candidates: readonly DynamicCompletionCandidate[],
  current: string,
  filter: boolean,
  ignoreCase = false,
): readonly DynamicCompletionCandidate[] {
  const seen = new Set<string>();
  const normalizedCurrent = ignoreCase ? current.toLowerCase() : current;
  return Object.freeze(
    candidates
      .filter(({ value }) => {
        const normalizedValue = ignoreCase ? value.toLowerCase() : value;
        if (filter && !normalizedValue.startsWith(normalizedCurrent)) {
          return false;
        }
        if (seen.has(value)) {
          return false;
        }
        seen.add(value);
        return true;
      })
      .map((candidate) => Object.freeze({ ...candidate })),
  );
}

function freezeValues(values: Readonly<Record<string, unknown>>): DynamicCompletionValues {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(values).map(([name, value,]) => [name, Array.isArray(value) ? Object.freeze([...value]) : value]),
    ),
  );
}

function freezeRawValues(values: Readonly<Record<string, readonly string[]>>): DynamicCompletionRawValues {
  return Object.freeze(
    Object.fromEntries(Object.entries(values).map(([name, value,]) => [name, Object.freeze([...value])])),
  );
}

export function freezeResult(result: DynamicCompletionResult): DynamicCompletionResult {
  return Object.freeze({
    ...result,
    candidates: Object.freeze([...result.candidates]),
    commandPath: Object.freeze([...result.commandPath]),
  });
}
