import type {
  DynamicCompletionCandidate,
  DynamicCompletionResult,
  ScanState,
  ValueTarget,
} from './types.js';

import { suppliedArgument } from '../../command/parsing/argument-state.js';
import {
  requiredValues,
  validateRelations,
} from '../../command/parsing/relations.js';
import {
  repairable,
  repairNames,
  repairTargets,
  repairValues,
} from '../../command/repair-inputs.js';
import { rankSpellings } from '../../command/repair-spelling.js';
import { CliError } from '../../result/error.js';
import {
  filterAndDedupe,
  freezeResult,
  suggestValues,
} from './candidates.js';
import { filterConflicts } from './conflicts.js';
import { valueTarget } from './scan.js';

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
    const source = command.arguments.find(
      (arg) =>
        !arg.sensitive
        && !arg.hidden
        && arg.long
        && suppliedArgument(state, arg.name)
        && (arg.name === error.argumentName || error.relatedArguments.includes(arg.name)),
    );
    return {
      names,
      expected: requiredValues.get(error)?.expected,
      why: source ? 'Required by --' + source.long : 'Required',
    };
  }
  return {
    names: command.arguments
      .filter((arg) => arg.presence === 'required' && !suppliedArgument(state, arg.name))
      .map((arg) => arg.name),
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
  const { command, args } = state.active;
  const { names, expected, why } = nextRequirement(state);
  const argument = result.argument;
  if (
    filter
    && !result.candidates.length
    && result.current
    && argument
    && !argument.completion
    && repairable(command, argument)
    && !(names.includes(argument.name) && expected !== undefined)
  ) {
    // Reuse completion's active component, including record key exclusions and
    // hidden choices. Compare just the fragment, never the preserved prefix.
    const { current, outputPrefix } = target ?? valueTarget(argument, word, '');
    const prefix = current.slice(0, current.length - result.current.length);
    const { candidates } = suggestValues(argument.parser, current, false);
    const byFragment = new Map(candidates.map((item) => [item.value.slice(prefix.length), item]));
    const matches = rankSpellings(result.current, [...byFragment.keys()], true).slice(0, 5);
    if (matches.length) {
      return freezeResult({
        ...result,
        candidates: matches.map(({ value }) => {
          const candidate = byFragment.get(value)!;
          return Object.freeze({ ...candidate, value: outputPrefix + candidate.value });
        }),
      });
    }
  }
  if (target) {
    const arg = target.argument;
    if (
      expected === undefined
      || !names.includes(arg.name)
      || arg.completion
      || !repairable(command, arg)
      || arg.valueDelimiter !== undefined
    ) {
      return result;
    }
    const candidates = repairValues(arg, expected)
      .filter(shellWord)
      .map((value) => ({ value: target.outputPrefix + value }));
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
    for (const { value } of repairNames(command, args, word)) {
      preferred.push({ value });
    }
  }
  return freezeResult({
    ...result,
    ...filterConflicts(state, filterAndDedupe([...preferred, ...result.candidates], '', false)),
  });
}

// Inferred relation values may be arbitrary application strings. Never inject
// shell syntax into a generated completion script's unquoted candidate.
function shellWord(value: string): boolean {
  return /^[a-zA-Z0-9_./:@+-]+$/.test(value);
}
