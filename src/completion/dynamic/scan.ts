import {
  ArgumentAction,
  collectsArgumentValues,
  type ArgumentDefinition,
} from '../../argument/index.js';
import {
  readEnv,
  type Environment,
} from '../../command/environment.js';
import {
  copyArgumentState,
  decideArgumentSource,
  defaultArgument,
  environmentPolicy,
  hasCommandLineInput,
  recordSuppliedArgument,
  restoreArgumentDefault,
  suppliedArgument,
  transitionArgumentState,
  type ArgumentValues,
} from '../../command/parsing/argument-state.js';
import {
  argumentLongNames,
  matchSubcommand,
  parseLongOptionToken,
  parseShortOptionCluster,
  splitArgumentValue,
} from '../../command/parsing/recognition.js';
import {
  applyValueRelations,
  collectOverrideTargets,
} from '../../command/parsing/relations.js';
import {
  acceptsOptionLookingPositional,
  ArgvCursor,
  wordScope,
} from '../../command/parsing/transitions.js';
import type { CommandDefinition } from '../../command/schema.js';
import type {
  CommandConfig,
  ConfigValue,
} from '../../configuration/shape.js';
import { prepareConfigValue } from '../../configuration/value.js';
import { completionDefault } from '../default-subcommand.js';
import type {
  ScanState,
  ValueTarget,
} from './types.js';

export function createScanState(
  root: CommandDefinition,
  env: Environment,
  config: CommandConfig | undefined,
  words: readonly string[],
): ScanState {
  const state: ScanState = {
    cursor: new ArgvCursor(words),
    active: {
      ...wordScope(root, [], completionDefault(root)),
      commandPath: [root.name],
      config,
    },
    env,
    owners: new Map(),
    scopes: new Map(),
    values: {},
    argumentStates: new Map(),
    rawValues: {},
  };
  for (const argument of root.arguments) {
    state.owners.set(argument.name, root);
  }
  initializeArguments(root.arguments, state);
  return state;
}

export function finalizeRelations(state: ScanState): void {
  finalizeScope(
    state.active.command,
    state,
    state,
    state.active.config,
    state.active.inheritedGlobals,
  );
  for (const [definition, scope,] of [...state.scopes].reverse()) {
    // Globals can be supplied after a child is selected. Resolve the parent's
    // rules using those final values and its saved, unshadowed local values.
    const globals = [
      ...scope.inheritedGlobals,
      ...definition.arguments.filter(({ global }) => global),
    ];
    for (const argument of globals) {
      if (isVisibleArgument(state, argument)) {
        copyArgument(state, scope, argument.name);
      }
    }
    finalizeScope(definition, scope, state, scope.config, scope.inheritedGlobals);
    for (const argument of scope.inheritedGlobals) {
      if (isVisibleArgument(state, argument)) {
        copyArgument(scope, state, argument.name);
      }
    }
    for (const { name } of definition.arguments) {
      if (state.owners.get(name) === definition) {
        copyArgument(scope, state, name);
      }
    }
  }
}

function isVisibleArgument(state: ScanState, argument: ArgumentDefinition): boolean {
  return state.owners.get(argument.name)?.arguments.includes(argument) === true;
}

function finalizeScope(
  definition: CommandDefinition,
  target: ArgumentValues,
  state: ScanState,
  config: CommandConfig | undefined,
  inheritedGlobals: readonly ArgumentDefinition[],
): void {
  const overriddenTargets = collectOverrideTargets(definition, target);
  for (const argument of definition.arguments) {
    if (argument.env === undefined) {
      continue;
    }
    if (decideArgumentSource(target, argument, { kind: 'env', overridden: overriddenTargets.has(argument.name) }) !== 'apply') {
      continue;
    }
    const raw = readEnv(state.env, argument.env);
    if (raw !== undefined) {
      const visibleRawValues = state.owners.get(argument.name) === definition ? state.rawValues : undefined;
      applyEnvironmentValue(argument, raw, target, visibleRawValues);
    }
  }
  applyConfigValues(definition, config, target, state, inheritedGlobals, overriddenTargets);
  applyValueRelations(definition, target, state.env, overriddenTargets);
}

function applyEnvironmentValue(
  argument: ArgumentDefinition,
  raw: string,
  target: ArgumentValues,
  visibleRawValues: ScanState['rawValues'] | undefined,
): void {
  if (argument.kind === 'flag') {
    if (argument.color) {
      target.values[argument.name] = false;
      transitionArgumentState(target, argument.name, environmentPolicy);
    } else {
      target.values[argument.name] = argument.action === ArgumentAction.SetTrue;
      recordSuppliedArgument(target, argument.name, 'env');
    }
    return;
  }
  if (argument.kind === 'count') {
    const count = Number(raw);
    if (Number.isSafeInteger(count) && count >= 0) {
      target.values[argument.name] = count;
      recordSuppliedArgument(target, argument.name, 'env');
    }
    return;
  }

  const values = splitArgumentValue(argument, raw);
  if (argument.output === 'scalar' && values.length > 1) {
    return;
  }
  transitionArgumentState(target, argument.name, { kind: 'unparsed', input: 'env' });
  if (visibleRawValues !== undefined) {
    visibleRawValues[argument.name] = [...values];
  }
  target.values[argument.name] = collectsArgumentValues(argument) ? [] : undefined;
  const parsed = parseCompletionValues(argument, values);
  if (parsed.length > 0) {
    storeCompletedValues(argument, parsed, target, 'env');
  }
}

function applyConfigValues(
  definition: CommandDefinition,
  config: CommandConfig | undefined,
  target: ArgumentValues,
  state: ScanState,
  inheritedGlobals: readonly ArgumentDefinition[],
  overriddenTargets: ReadonlySet<string>,
): void {
  if (config?.values === undefined) {
    return;
  }
  for (const [name, value,] of Object.entries(config.values)) {
    const localArgument = definition.arguments.find(({ name: argumentName }) => argumentName === name);
    const argument = localArgument
      ?? inheritedGlobals.find(({ name: argumentName }) => argumentName === name);
    if (argument === undefined) {
      continue;
    }
    const action = decideArgumentSource(target, argument, {
      kind: 'config',
      env: state.env,
      overridden: overriddenTargets.has(name),
    });
    if (action !== 'apply') {
      continue;
    }
    const visible = localArgument === undefined
      ? isVisibleArgument(state, argument)
      : state.owners.get(name) === definition;
    applyConfigValue(argument, value, target, state, visible);
  }
}

function applyConfigValue(
  argument: ArgumentDefinition,
  value: ConfigValue,
  target: ArgumentValues,
  state: ScanState,
  visibleRawValues: boolean,
): void {
  const prepared = prepareConfigValue(argument, value);
  if (prepared.kind === 'error') {
    return;
  }
  if (prepared.kind === 'switch') {
    target.values[argument.name] = prepared.value;
    recordSuppliedArgument(target, argument.name, 'config');
    return;
  }
  target.values[argument.name] = collectsArgumentValues(argument) ? [] : undefined;
  if (visibleRawValues) {
    state.rawValues[argument.name] = [...prepared.values];
  }
  storeCompletedValues(argument, parseCompletionValues(argument, prepared.values), target, 'config');
}

function copyArgument(from: ArgumentValues, to: ArgumentValues, name: string): void {
  to.values[name] = from.values[name];
  copyArgumentState(from, to, name);
}

function initializeArguments(
  argumentsToInitialize: readonly ArgumentDefinition[],
  state: ScanState,
): void {
  for (const argument of argumentsToInitialize) {
    delete state.rawValues[argument.name];
    if (argument.color) {
      const disabled = readEnv(state.env, 'NO_COLOR') !== undefined;
      state.values[argument.name] = !disabled
        && process.stdout.isTTY === true
        && readEnv(state.env, 'TERM') !== 'dumb';
      transitionArgumentState(
        state,
        argument.name,
        disabled ? environmentPolicy : defaultArgument,
      );
    } else {
      restoreArgumentDefault(state, argument);
    }
  }
}

export function scanWords(state: ScanState): void {
  while (true) {
    const step = state.cursor.next(state.active, 'scan');
    if (step === undefined) {
      return;
    }
    switch (step.kind) {
      case 'long-option':
        scanLongOption(state, step.token);
        break;
      case 'short-options':
        scanShortOptions(state, step.token);
        break;
      case 'enter-default':
      case 'enter-child':
        enterSubcommand(state, step.child);
        break;
      case 'positional':
        storeArgumentValues(step.argument, step.values, state);
        break;
      // A partial command can still offer completions after a display request or an invalid word.
      case 'help':
      case 'subcommand-help':
      case 'version':
      case 'json':
      case 'unexpected':
      case 'ambiguous':
        break;
    }
  }
}

/** Enter implicit scopes without consuming the unfinished cursor word. */
export function implicitValueTarget(state: ScanState, word: string): ValueTarget | undefined {
  let entered = false;
  while (true) {
    const child = state.cursor.implicitChild(state.active, word);
    if (child === undefined) {
      return entered ? findValueTarget(state, word) : undefined;
    }
    enterSubcommand(state, child);
    entered = true;
  }
}

export function resolvePendingWordBoundary(state: ScanState, currentWord: string): void {
  const pending = state.cursor.finishOption(currentWord, (word) => resolveSubcommand(state.active.command, word) !== undefined);
  if (pending?.consumed === 0) {
    storeDefaultMissing(pending.argument, state);
  }
}

export function activeArguments(state: ScanState): readonly ArgumentDefinition[] {
  return state.active.args;
}

function activeNamedArgument(
  state: ScanState,
  long: string,
): ArgumentDefinition | undefined {
  return activeArguments(state).find(
    (argument) =>
      argument.kind !== 'positional'
      && argumentLongNames(argument).includes(long),
  );
}

function activeShortArgument(
  state: ScanState,
  short: string,
): ArgumentDefinition | undefined {
  return activeArguments(state).find(
    (argument) => argument.kind !== 'positional' && argument.short === short,
  );
}

function scanLongOption(state: ScanState, word: string): void {
  const { name, inlineValue } = parseLongOptionToken(word);
  const argument = activeNamedArgument(state, name);
  if (argument === undefined) {
    return;
  }
  if (argument.kind === 'flag' || argument.kind === 'count') {
    storeSwitch(argument, state, argument.negativeLong === name ? false : undefined);
    return;
  }

  startOption(state, argument, inlineValue);
}

function scanShortOptions(state: ScanState, word: string): void {
  const cluster = parseShortOptionCluster(word);
  for (const [index, short,] of cluster.entries()) {
    const argument = activeShortArgument(state, short);
    if (argument === undefined) {
      return;
    }
    if (argument.kind === 'flag' || argument.kind === 'count') {
      storeSwitch(argument, state);
      continue;
    }

    const source = cluster.slice(index + 1).join('');
    startOption(state, argument, source === '' ? undefined : source.startsWith('=') ? source.slice(1) : source);
    return;
  }
}

function startOption(state: ScanState, argument: ArgumentDefinition, inline: string | undefined): void {
  if (inline === undefined && argument.requireEquals) {
    storeDefaultMissing(argument, state);
    return;
  }
  const consumed = state.cursor.readOption(
    argument,
    inline,
    (word) => resolveSubcommand(state.active.command, word) !== undefined,
    (values, _index, count) => storeArgumentValues(argument, values, state, count === 0),
  );
  if (consumed === 0 && state.cursor.state.kind === 'command') {
    storeDefaultMissing(argument, state);
  }
}

function storeDefaultMissing(
  argument: ArgumentDefinition,
  state: ScanState,
): void {
  if (!argument.hasDefaultMissingValue && argument.minValues > 0) {
    return;
  }
  beginArgumentInput(argument, state, true);
  storeCompletedValues(argument, argument.hasDefaultMissingValue ? [argument.defaultMissingValue] : [], state, 'cli');
}

function storeArgumentValues(
  argument: ArgumentDefinition,
  rawValues: readonly string[],
  state: ScanState,
  occurrenceStart = true,
): void {
  beginArgumentInput(argument, state, occurrenceStart);
  const storedRaw = state.rawValues[argument.name] ?? [];
  storedRaw.push(...rawValues);
  state.rawValues[argument.name] = storedRaw;

  const parsed = parseCompletionValues(argument, rawValues);
  if (parsed.length > 0) {
    storeCompletedValues(argument, parsed, state, 'cli');
  }
}

function parseCompletionValues(argument: ArgumentDefinition, rawValues: readonly string[]): unknown[] {
  const parsed: unknown[] = [];
  for (const raw of rawValues) {
    try {
      const value = argument.parser === undefined ? raw : argument.parser.parse(raw);
      if (value !== undefined) {
        parsed.push(value);
      }
    } catch {
      // Completion must continue when a partial value cannot be parsed yet.
    }
  }
  return parsed;
}

function beginArgumentInput(
  argument: ArgumentDefinition,
  state: ScanState,
  occurrenceStart: boolean,
): void {
  if (!hasCommandLineInput(state, argument.name) || (occurrenceStart && shouldOverrideSelf(argument, state))) {
    transitionArgumentState(state, argument.name, { kind: 'unparsed', input: 'cli' });
    state.rawValues[argument.name] = [];
    state.values[argument.name] = collectsArgumentValues(argument) ? [] : undefined;
  }
}

function storeCompletedValues(
  argument: ArgumentDefinition,
  parsed: readonly unknown[],
  state: ArgumentValues,
  input: 'cli' | 'env' | 'config',
): void {
  if (parsed.length > 0) {
    if (collectsArgumentValues(argument)) {
      const current = state.values[argument.name];
      state.values[argument.name] = [...(Array.isArray(current) ? current : []), ...parsed];
    } else {
      state.values[argument.name] = parsed.at(-1);
    }
  }
  const previousCount = suppliedArgument(state, argument.name)?.valueCount ?? 0;
  recordSuppliedArgument(state, argument.name, input, { valueCount: previousCount + parsed.length });
}

function shouldOverrideSelf(
  argument: ArgumentDefinition,
  state: ScanState,
): boolean {
  return argument.kind === 'option'
    && !argument.repeatable
    && state.owners.get(argument.name)?.argsOverrideSelf === true;
}

function storeSwitch(
  argument: ArgumentDefinition,
  state: ScanState,
  explicitValue?: boolean,
): void {
  const firstCliValue = !hasCommandLineInput(state, argument.name);
  const colorDisabled = argument.color && readEnv(state.env, 'NO_COLOR') !== undefined;
  if (argument.kind === 'flag') {
    const value = explicitValue ?? argument.action !== 'setFalse';
    state.values[argument.name] = colorDisabled ? false : value;
  } else {
    const current = state.values[argument.name];
    state.values[argument.name] = !firstCliValue && typeof current === 'number'
      ? current + 1
      : 1;
  }
  recordSuppliedArgument(state, argument.name, 'cli', { source: colorDisabled ? 'env' : 'cli' });
}

function resolveSubcommand(
  definition: CommandDefinition,
  token: string,
): CommandDefinition | undefined {
  const match = matchSubcommand(definition, token);
  return match.kind === 'exact' || match.kind === 'unique'
    ? match.command
    : undefined;
}

function enterSubcommand(state: ScanState, child: CommandDefinition): void {
  const parent = state.active;
  state.scopes.set(parent.command, {
    values: { ...state.values },
    argumentStates: new Map(state.argumentStates),
    config: parent.config,
    inheritedGlobals: parent.inheritedGlobals,
  });
  state.active = {
    ...wordScope(child, [...parent.inheritedGlobals, ...parent.command.arguments.filter(({ global }) => global)], completionDefault(child)),
    commandPath: [...parent.commandPath, child.name],
    config: parent.config?.subcommands?.[child.name],
  };
  for (const argument of child.arguments) {
    state.owners.set(argument.name, child);
  }
  initializeArguments(child.arguments, state);
}

export function currentPositional(state: ScanState): ArgumentDefinition | undefined {
  return state.cursor.positional(state.active);
}

export function findValueTarget(
  state: ScanState,
  currentWord: string,
): ValueTarget | undefined {
  const argvState = state.cursor.state;
  if (argvState.kind === 'option-values') {
    return valueTarget(argvState.argument, currentWord, '');
  }
  const positional = currentPositional(state);
  if (
    argvState.kind === 'literal' || positional?.literal === true || acceptsOptionLookingPositional(state.active, positional, currentWord)
  ) {
    return positional === undefined ? undefined : valueTarget(positional, currentWord, '');
  }

  if (currentWord.startsWith('--')) {
    const equalsIndex = currentWord.indexOf('=');
    if (equalsIndex >= 0) {
      const argument = activeNamedArgument(state, currentWord.slice(2, equalsIndex));
      if (argument?.kind === 'option') {
        return valueTarget(
          argument,
          currentWord.slice(equalsIndex + 1),
          currentWord.slice(0, equalsIndex + 1),
        );
      }
    }
    return undefined;
  }

  if (currentWord.startsWith('-') && currentWord !== '-') {
    const cluster = currentWord.slice(1);
    for (let index = 0; index < cluster.length; index += 1) {
      const short = cluster.charAt(index);
      const argument = activeShortArgument(state, short);
      if (argument === undefined) {
        break;
      }
      if (argument.kind !== 'option') {
        continue;
      }
      const prefixEnd = cluster[index + 1] === '=' ? index + 3 : index + 2;
      const outputPrefix = currentWord.slice(0, prefixEnd);
      return valueTarget(argument, currentWord.slice(prefixEnd), outputPrefix);
    }
    return undefined;
  }

  return undefined;
}

export function valueTarget(
  argument: ArgumentDefinition,
  current: string,
  outputPrefix: string,
): ValueTarget {
  if (argument.valueDelimiter === undefined || argument.joinWith !== undefined) {
    return { argument, current, outputPrefix };
  }
  const delimiterIndex = current.lastIndexOf(argument.valueDelimiter);
  if (delimiterIndex < 0) {
    return { argument, current, outputPrefix };
  }
  const start = delimiterIndex + argument.valueDelimiter.length;
  return {
    argument,
    current: current.slice(start),
    outputPrefix: outputPrefix + current.slice(0, start),
  };
}
