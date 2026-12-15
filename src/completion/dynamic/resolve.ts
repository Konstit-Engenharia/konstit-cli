import type { Environment } from '../../command/environment.js';
import type { CommandType } from '../../command/types.js';
import type {
  DynamicCompletionCandidate,
  DynamicCompletionOptions,
  DynamicCompletionResult,
  ScanState,
  ValueTarget,
} from './types.js';

import { expandArgumentFiles } from '../../command/parsing/argument-files.js';
import { getCommandDefinition } from '../../command/store.js';
import { validateConfigShape } from '../../configuration/shape.js';
import {
  completeArgument,
  filterAndDedupe,
  freezeResult,
  namedCandidates,
  subcommandCandidates,
} from './candidates.js';
import { conflictInfo } from './conflicts.js';
import { repairCompletion } from './repair.js';
import {
  createScanState,
  currentPositional,
  finalizeRelations,
  findValueTarget,
  implicitValueTarget,
  resolvePendingWordBoundary,
  scanWords,
  valueTarget,
} from './scan.js';

/**
 * Resolves one completion request without generating or invoking a shell script. argv excludes the executable and
 * includes the incomplete word.
 *
 * @param {CommandType} configuredCommand - Command to complete.
 * @param {readonly string[]} argv - Command-line tokens without the runtime or script name.
 * @param {DynamicCompletionOptions} [options] - Completion request settings.
 * @returns {Promise<DynamicCompletionResult>} Completion candidates and shell directives.
 */
export function resolveDynamicCompletion(
  configuredCommand: CommandType,
  argv: readonly string[],
  options: DynamicCompletionOptions = {},
): Promise<DynamicCompletionResult> {
  return resolveCompletion(configuredCommand, argv, options, options.env ?? Bun.env);
}

/**
 * Resolves a completion request with an explicit environment snapshot.
 *
 * @param {CommandType} configuredCommand - Command to complete.
 * @param {readonly string[]} argv - Command-line tokens without the runtime or script name.
 * @param {DynamicCompletionOptions} options - Completion request settings.
 * @param {Environment} env - Environment for this invocation.
 * @returns {Promise<DynamicCompletionResult>} Completion candidates and shell directives.
 */
export async function resolveCompletion(
  configuredCommand: CommandType,
  argv: readonly string[],
  options: DynamicCompletionOptions,
  env: Environment,
): Promise<DynamicCompletionResult> {
  const cursor = options.cursor ?? (argv.length === 0 ? 0 : argv.length - 1);
  validateCursor(cursor, argv.length);
  validateConfigShape(options.config);

  const input = Object.freeze([...argv]);
  const currentWord = input[cursor] ?? '';
  const filter = options.filter ?? true;
  const definition = getCommandDefinition(configuredCommand);
  const precedingWords = input.slice(0, cursor);
  const words = options.argumentFiles === true ? expandArgumentFiles(definition, precedingWords).tokens : precedingWords;
  const state = createScanState(definition, env, options.config, words);
  scanWords(state);
  const plan = planCompletion(state, currentWord);
  finalizeRelations(state);
  if (options.repair && plan.kind === 'value' && plan.target.argument.kind === 'option') {
    const argument = plan.target.argument;
    const { reason } = conflictInfo(state, argument);
    if (reason) {
      return freezeResult({
        argument,
        commandPath: state.active.commandPath,
        current: plan.target.current,
        candidates: [],
        conflicts: Object.freeze([Object.freeze({ value: '--' + argument.long, reason })]),
      });
    }
  }
  const result = await completePlan(plan, state, input, cursor, filter, currentWord);
  return options.repair
    ? repairCompletion(state, result, currentWord, filter, plan.kind === 'value' ? plan.target : undefined)
    : result;
}

async function completePlan(
  plan: CompletionPlan,
  state: ScanState,
  input: readonly string[],
  cursor: number,
  filter: boolean,
  currentWord: string,
): Promise<DynamicCompletionResult> {
  switch (plan.kind) {
    case 'value':
      return completeArgument(state, plan.target, input, cursor, filter);
    case 'command':
      return freezeResult({
        candidates: filterAndDedupe(plan.candidates, currentWord, filter),
        commandPath: plan.commandPath,
        current: currentWord,
      });
    case 'positional': {
      const result = await completeArgument(state, plan.target, input, cursor, filter);
      // Positional candidates already used the active parser's case policy.
      const commands = filterAndDedupe(plan.candidates, currentWord, filter);
      return freezeResult({ ...result, candidates: filterAndDedupe([...commands, ...result.candidates], '', false) });
    }
  }
}

type CompletionPlan =
  | { kind: 'value'; target: ValueTarget; }
  | { kind: 'command'; commandPath: readonly string[]; candidates: DynamicCompletionCandidate[]; }
  | { kind: 'positional'; target: ValueTarget; candidates: DynamicCompletionCandidate[]; };

function planCompletion(state: ScanState, currentWord: string): CompletionPlan {
  resolvePendingWordBoundary(state, currentWord);
  const target = findValueTarget(state, currentWord);
  if (target !== undefined) {
    return { kind: 'value', target };
  }

  // Capture the parent candidates before an implicit child takes ownership of the word.
  const candidates: DynamicCompletionCandidate[] = [];
  const commandPath = state.active.commandPath;
  if (state.cursor.state.kind !== 'literal' && (currentWord.length === 0 || currentWord.startsWith('-'))) {
    candidates.push(...namedCandidates(state));
  }
  if (state.cursor.state.kind !== 'literal' && !currentWord.startsWith('-')) {
    candidates.push(...subcommandCandidates(state));
  }

  const implicitTarget = implicitValueTarget(state, currentWord);
  if (implicitTarget !== undefined && implicitTarget.argument.kind !== 'positional') {
    return { kind: 'value', target: implicitTarget };
  }
  const positional = !currentWord.startsWith('-') ? currentPositional(state) : implicitTarget?.argument;
  if (positional === undefined) {
    return { kind: 'command', commandPath, candidates };
  }
  return {
    kind: 'positional',
    target: implicitTarget ?? valueTarget(positional, currentWord, ''),
    candidates,
  };
}

function validateCursor(cursor: number, argvLength: number): void {
  if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > argvLength) {
    throw new RangeError('The completion cursor must be an argv index or argv.length');
  }
}
