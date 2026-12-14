import { suppliedArgument } from '../../command/parsing/argument-state.js';
import {
  requiredValues,
  validateRelations,
} from '../../command/parsing/relations.js';
import {
  repairable,
  repairTargets,
  repairValues,
} from '../../command/repair-inputs.js';
import { suggestTokenCandidates } from '../../help/diagnostics.js';
import { CliError } from '../../result/error.js';
import {
  filterAndDedupe,
  freezeResult,
} from './candidates.js';
import { filterConflicts } from './conflicts.js';
import type {
  DynamicCompletionCandidate,
  DynamicCompletionResult,
  ScanState,
  ValueTarget,
} from './types.js';

// Use the finalized scan snapshot. Replaying the parser here would invoke validators
// and external command resolvers for incomplete text on every keystroke.
function nextRequirement(state: ScanState) {
  const { command, commandPath, inheritedGlobals } = state.active;
  try {
    validateRelations(command, commandPath, state, inheritedGlobals);
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error;
    }
    const names = repairTargets(error);
    const source = command.arguments.find((arg) =>
      !arg.sensitive && !arg.hidden && arg.long && suppliedArgument(state, arg.name)
      && (arg.name === error.argumentName || error.relatedArguments.includes(arg.name))
    );
    return { names, expected: requiredValues.get(error)?.expected, why: source ? 'Required by --' + source.long : 'Required' };
  }
  return {
    names: command.arguments.filter((arg) => arg.presence === 'required' && !suppliedArgument(state, arg.name)).map((arg) => arg.name),
    expected: undefined,
    why: 'Required',
  };
}

export function repairCompletion(
  state: ScanState,
  result: DynamicCompletionResult,
  word: string,
  filter: boolean,
  target?: ValueTarget,
): DynamicCompletionResult {
  if (state.cursor.state.kind === 'literal') {
    return result;
  }
  const { command, inheritedGlobals, args } = state.active;
  const { names, expected, why } = nextRequirement(state);
  if (target) {
    const arg = target.argument;
    if (
      expected === undefined || !names.includes(arg.name) || arg.completion || !repairable(command, arg) || arg.valueDelimiter !== undefined
    ) {
      return result;
    }
    const candidates = repairValues(arg, expected).filter(shellWord).map((value) => ({ value: target.outputPrefix + value }));
    return freezeResult({ ...result, candidates: filterAndDedupe(candidates, word, filter, arg.parser?.ignoreCase) });
  }
  const preferred: DynamicCompletionCandidate[] = [];
  for (const name of names) {
    const arg = args.find((item) => item.name === name);
    if (!arg?.long || !repairable(command, arg)) {
      continue;
    }
    const spelling = '--' + arg.long;
    const match = result.candidates.find((item) => item.value === spelling);
    if (!match) {
      continue;
    }
    const candidate = { ...match, description: match.description ? why + ' · ' + match.description : why };
    if (arg.kind === 'option' && !arg.completion && arg.maxValues === 1) {
      for (const value of repairValues(arg, expected).filter(shellWord).slice(0, 5)) {
        preferred.push({ ...candidate, value: spelling + '=' + value });
      }
    }
    preferred.push(candidate);
  }
  if (!result.candidates.length && filter && word && !word.includes('=')) {
    for (const value of suggestTokenCandidates(word, command, inheritedGlobals)) {
      const visible = word.startsWith('-')
        ? args.some((arg) => repairable(command, arg) && (value === '--' + arg.long || value === '-' + arg.short))
        : command.subcommands.some((child) => child.name === value && !child.hidden);
      if (visible) {
        preferred.push({ value });
      }
    }
  }
  return freezeResult({ ...result, ...filterConflicts(state, filterAndDedupe([...preferred, ...result.candidates], '', false)) });
}

// Inferred relation values may be arbitrary application strings. Never inject
// shell syntax into a generated completion script's unquoted candidate.
function shellWord(value: string): boolean {
  return /^[a-zA-Z0-9_./:@+-]+$/.test(value);
}
