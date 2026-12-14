import type { ParseOptions } from '../configuration/shape.js';
import { sanitizeDiagnostic } from '../help/diagnostics.js';
import {
  ErrorKind,
  type CliError,
  type ParseResult,
} from '../result/error.js';
import { tryParseConfigured } from './parse.js';
import {
  conflictLocations,
  requiredValues,
} from './parsing/relations.js';
import {
  inputSite,
  repairable,
  repairTargets,
  repairValues,
} from './repair-inputs.js';
import type { CommandDefinition } from './schema.js';

/** Indices apply in sequence. 'replace' preserves an inline suffix. 'set' replaces the whole token. */
export interface RepairEdit {
  readonly type: 'insert' | 'replace' | 'remove' | 'set';
  readonly index: number;
  readonly token: string;
}

/** A parser-verified invocation. The argv array may contain sensitive user input. */
export interface CommandRepair {
  readonly argv: readonly string[];
  readonly edits: readonly RepairEdit[];
  readonly cost: number;
}

/** A single unresolved argv token and its value parser. */
export interface RepairInput {
  readonly argumentName: string;
  readonly index: number;
  readonly prefix: string;
  readonly placeholder: string;
  /** Parses an individual answer. Full command validation is done by the template. */
  parse(raw: string): unknown;
}

type Answers = string | readonly string[];

export interface RepairTemplate<Value = unknown> {
  readonly argv: readonly string[];
  readonly edits: readonly RepairEdit[];
  /** First unresolved input, retained for single-input callers. */
  readonly input: RepairInput;
  readonly inputs: readonly RepairInput[];
  fill(answers: Answers): readonly string[];
  validate(answers: Answers): ParseResult<Value>;
}

interface Candidate<Value> {
  readonly repair: CommandRepair;
  readonly result: ParseResult<Value>;
}

function createTemplate<Value>(
  repair: CommandRepair,
  inputs: readonly RepairInput[],
  parse: (argv: readonly string[]) => ParseResult<Value>,
): RepairTemplate<Value> {
  const fill = (answers: Answers) => {
    const values = typeof answers === 'string' ? [answers] : answers;
    if (values.length !== inputs.length) {
      throw new RangeError('Expected ' + inputs.length + ' repair input(s)');
    }
    const argv = [...repair.argv];
    inputs.forEach(({ index, prefix }, i) => {
      argv[index] = prefix + values[i];
    });
    return argv;
  };
  return { argv: repair.argv, edits: repair.edits, inputs, input: inputs[0]!, fill, validate: (answers) => parse(fill(answers)) };
}

function* editsFor(
  root: CommandDefinition,
  argv: readonly string[],
  error: CliError,
): Generator<RepairEdit & { input?: RepairTemplate['input']; }> {
  let command = root;
  const globals = [];
  for (const name of error.commandPath.slice(1)) {
    globals.push(...command.arguments.filter((arg) => arg.global));
    const child = command.subcommands.find((item) => item.name === name);
    if (!child) {
      return;
    }
    command = child;
  }
  const args = [...command.arguments, ...globals].filter((arg) => repairable(command, arg));
  const { kind, tokenIndex } = error;
  if (kind === ErrorKind.UnknownArgument || kind === ErrorKind.InvalidSubcommand) {
    if (tokenIndex === undefined) {
      return;
    }
    const original = argv[tokenIndex];
    if (!original || (original.startsWith('-') && !original.startsWith('--') && original.length !== 2)) {
      return;
    }
    for (const token of error.suggestions) {
      const visible = original.startsWith('-')
        ? args.some((arg) =>
          (arg.long !== undefined && token === '--' + arg.long) || (arg.short !== undefined && token === '-' + arg.short)
        )
        : command.subcommands.some((child) => !child.hidden && child.name === token);
      if (visible) {
        yield { type: 'replace', index: tokenIndex, token };
      }
    }
    return;
  }
  if (kind === ErrorKind.ArgumentConflict) {
    for (const [name, index,] of conflictLocations.get(error) ?? []) {
      const arg = args.find((item) => item.name === name);
      const token = argv[index];
      if (arg?.kind === 'flag' && token === '--' + arg.long) {
        yield { type: 'remove', index, token };
      }
    }
    return;
  }
  const names = repairTargets(error);
  // A list of missing mandatory arguments is conjunctive. Expand it in declaration
  // order so permutations cannot consume the search budget or swap positionals.
  const mandatory = kind === ErrorKind.MissingRequiredArgument
    && args.some((arg) => arg.name === error.argumentName && (arg.presence === 'required' || arg.presence === 'without-subcommand'));
  const separator = argv.indexOf('--');
  const index = separator < 0 ? argv.length : separator;
  for (const name of mandatory ? names.slice(0, 1) : names) {
    const arg = args.find((item) => item.name === name);
    if (!arg) {
      continue;
    }
    if (arg.kind === 'option' || arg.kind === 'positional') {
      const site = inputSite(arg, error, argv, index);
      if (!site) {
        continue;
      }
      const required = name === error.argumentName ? requiredValues.get(error) : undefined;
      const values = repairValues(arg, required?.expected);
      for (const value of values) {
        yield { type: site.type, index: site.index, token: site.prefix + value };
      }
      if (
        values.length === 0 && !required
        && (kind === ErrorKind.MissingRequiredArgument || kind === ErrorKind.MissingDependency || kind === ErrorKind.TooFewValues
          || kind === ErrorKind.NoEquals)
      ) {
        const placeholder = '<' + (arg.valueName ?? arg.name.toUpperCase()) + '>';
        yield {
          type: site.type,
          index: site.index,
          token: site.prefix + placeholder,
          input: { argumentName: arg.name, index: site.index, prefix: site.prefix, placeholder, parse: (raw) => arg.parser!.parse(raw) },
        };
      }
      continue;
    }
    const token = '--' + arg.long;
    if (!argv.includes(token)) {
      yield { type: 'insert', index, token };
    }
  }
}

/** Breadth-first expansion follows the parser's next failure, never dispatching handlers. */
export function findRepairs<Value>(
  root: CommandDefinition,
  argv: readonly string[],
  initial: ParseResult<Value>,
  color: boolean,
  options: ParseOptions,
): { verified: Candidate<Value>[]; templates: RepairTemplate<Value>[]; } {
  const templates: RepairTemplate<Value>[] = [];
  const verified: Candidate<Value>[] = [];
  if (initial.type !== 'error' || options.argumentFiles) {
    return { verified, templates };
  }
  const queue: (Candidate<Value> & { inputs: readonly RepairInput[]; })[] = [{
    repair: { argv, edits: [], cost: 0 },
    result: initial,
    inputs: [],
  }];
  const seen = new Set([JSON.stringify([argv, []])]);
  for (const { repair, result, inputs } of queue) {
    if (result.type !== 'error' || repair.cost >= 6) {
      continue;
    }
    for (const { input, ...edit } of editsFor(root, repair.argv, result.error)) {
      const next = [...repair.argv];
      if (edit.type === 'insert') {
        next.splice(edit.index, 0, edit.token);
      } else if (edit.type === 'set') {
        next[edit.index] = edit.token;
      } else if (edit.type === 'remove') {
        next.splice(edit.index, 1);
      } else {
        const original = next[edit.index]!;
        const equals = original.indexOf('=');
        next[edit.index] = edit.token + (equals < 0 ? '' : original.slice(equals));
      }
      const edits = [...repair.edits, edit];
      const delta = edit.type === 'insert' ? 1 : edit.type === 'remove' ? -1 : 0;
      const slots = inputs.filter((slot) => edit.type === 'insert' || slot.index !== edit.index)
        .map((slot) => slot.index >= edit.index ? { ...slot, index: slot.index + delta } : slot);
      if (input) {
        slots.push(input);
      }
      const key = JSON.stringify([next, slots.map((slot) => slot.index)]);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const locations = slots.length ? new Map(slots.map((slot) => [slot.index, slot.argumentName])) : undefined;
      const parsed = tryParseConfigured<Value>(root, next, color, options, undefined, locations);
      const candidate = { argv: next, edits, cost: repair.cost + 1 };
      if (parsed.type === 'error') {
        queue.push({ repair: candidate, result: parsed, inputs: slots });
      } else if (parsed.type === 'value') {
        if (!locations) {
          verified.push({ repair: candidate, result: parsed });
        } else if (templates.length < 5) {
          templates.push(createTemplate(candidate, slots, (filled) => tryParseConfigured<Value>(root, filled, color, options)));
        }
      }
      if (verified.length >= 5 || seen.size > 64) {
        return { verified, templates };
      }
    }
  }
  return { verified, templates };
}

export function describeRepairs(repairs: readonly (CommandRepair | RepairTemplate)[]): string {
  return repairs.map((repair, i) => {
    const changes = repair.edits.map((edit) =>
      edit.type === 'remove'
        ? 'remove ' + edit.token
        : edit.type === 'insert'
        ? 'add ' + edit.token
        : 'replace argument ' + (edit.index + 1) + ' with ' + edit.token
    );
    return '  ' + (i + 1) + '. ' + ('input' in repair ? '[edit] ' : '') + sanitizeDiagnostic(changes.join(', '));
  }).join('\n');
}
