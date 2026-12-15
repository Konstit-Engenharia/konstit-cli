import type { ArgumentDefinition } from '../../argument/index.js';
import type { ValueSource } from '../../result/value-source.js';

import {
  readEnv,
  type Environment,
} from '../environment.js';

export type InputSource = Exclude<ValueSource, 'default'>;

interface SuppliedArgument {
  readonly kind: 'supplied';
  readonly input: InputSource;
  readonly source: InputSource;
  readonly valueCount: number;
  readonly occurrences: number;
  readonly tokenIndex: number | undefined;
  readonly configFile?: string;
}

// A missing map entry represents an absent argument. An implicit value can have
// a source without satisfying presence checks, as with defaults and NO_COLOR.
export type ArgumentState =
  | { readonly kind: 'implicit'; readonly source: 'default' | 'env'; }
  | { readonly kind: 'unparsed'; readonly input: 'cli' | 'env'; readonly source?: undefined; }
  | SuppliedArgument;

/** Legal provenance transitions for one argument. */
type ArgumentStateTransition =
  | { readonly kind: 'clear'; }
  | Exclude<ArgumentState, SuppliedArgument>
  | {
    readonly kind: 'supplied';
    readonly input: InputSource;
    readonly source?: InputSource;
    readonly valueCount?: number;
    readonly tokenIndex?: number | undefined;
  };

type Fallback =
  | { readonly kind: 'env'; readonly overridden: boolean; }
  | { readonly kind: 'config'; readonly overridden: boolean; readonly env: Environment; }
  | { readonly kind: 'prompt'; };

type FallbackAction = 'apply' | 'overridden' | 'keep-cli' | 'keep-env' | 'keep-config' | 'keep-supplied';

export interface ArgumentValues {
  readonly values: Record<string, unknown>;
  readonly argumentStates: Map<string, ArgumentState>;
}

export const defaultArgument = { kind: 'implicit', source: 'default' } as const;
export const environmentPolicy = { kind: 'implicit', source: 'env' } as const;

export function transitionArgumentState(
  state: ArgumentValues,
  name: string,
  transition: ArgumentStateTransition,
): void {
  switch (transition.kind) {
    case 'clear':
      state.argumentStates.delete(name);
      return;
    case 'implicit':
    case 'unparsed':
      state.argumentStates.set(name, transition);
      return;
    case 'supplied': {
      const previous = suppliedArgument(state, name);
      if (previous === undefined) {
        // Exclusivity diagnostics list supplied arguments in the order they became present.
        state.argumentStates.delete(name);
      }
      const occurrences = previous?.input === transition.input ? previous.occurrences + 1 : 1;
      state.argumentStates.set(name, {
        kind: 'supplied',
        input: transition.input,
        source: transition.source ?? transition.input,
        valueCount: transition.valueCount ?? 0,
        occurrences,
        tokenIndex: transition.tokenIndex,
      });
      return;
    }
  }
}

/**
 * Resolves whether a lower-precedence source may replace the current state.
 *
 * @param {ArgumentValues} state - Current parsing state.
 * @param {ArgumentDefinition} argument - Argument declaration.
 * @param {Fallback} fallback - Lower-priority value source.
 * @returns {FallbackAction} Action to take for the fallback.
 */
export function decideArgumentSource(
  state: ArgumentValues,
  argument: ArgumentDefinition,
  fallback: Fallback,
): FallbackAction {
  if (fallback.kind !== 'prompt' && fallback.overridden) {
    return 'overridden';
  }
  const current = state.argumentStates.get(argument.name);
  if (current?.kind !== 'implicit' && current?.input === 'cli') {
    return 'keep-cli';
  }
  if (fallback.kind === 'env') {
    return 'apply';
  }
  if (current?.source === 'env' || (current?.kind === 'unparsed' && current.input === 'env')) {
    return 'keep-env';
  }
  if (fallback.kind === 'prompt') {
    return current?.kind === 'supplied' ? 'keep-supplied' : 'apply';
  }
  if (current?.source === 'config') {
    return 'keep-config';
  }
  // Child config can see an inherited global before the parent has applied its environment.
  return argument.env !== undefined && readEnv(fallback.env, argument.env) !== undefined ? 'keep-env' : 'apply';
}

export function markArgumentConfigFile(state: ArgumentValues, name: string, configFile: string): void {
  const current = suppliedArgument(state, name);
  if (current !== undefined) {
    state.argumentStates.set(name, { ...current, configFile });
  }
}

export function copyArgumentState(from: ArgumentValues, to: ArgumentValues, name: string): void {
  const current = from.argumentStates.get(name);
  if (current === undefined) {
    transitionArgumentState(to, name, { kind: 'clear' });
  } else {
    to.argumentStates.set(name, current);
  }
}

export function restoreArgumentDefault(state: ArgumentValues, argument: ArgumentDefinition): void {
  const { name, defaultValues } = argument;
  if (defaultValues !== undefined || argument.presence === 'default') {
    state.values[name] = defaultValues === undefined ? argument.defaultValue : [...defaultValues];
    transitionArgumentState(state, name, defaultArgument);
    return;
  }
  state.values[name] = argument.repeatable || (argument.trailingVarArg && argument.output !== 'scalar') ? [] : undefined;
  transitionArgumentState(state, name, { kind: 'clear' });
}

export function suppliedArgument(state: ArgumentValues, name: string): SuppliedArgument | undefined {
  const argument = state.argumentStates.get(name);
  return argument?.kind === 'supplied' ? argument : undefined;
}

export function hasCommandLineInput(state: ArgumentValues, name: string): boolean {
  const argument = state.argumentStates.get(name);
  return argument?.kind !== 'implicit' && argument?.input === 'cli';
}

export function recordSuppliedArgument(
  state: ArgumentValues,
  name: string,
  input: InputSource,
  {
    source = input,
    valueCount = 0,
    tokenIndex,
  }: {
    readonly source?: InputSource;
    readonly valueCount?: number;
    readonly tokenIndex?: number | undefined;
  } = {},
): void {
  transitionArgumentState(state, name, {
    kind: 'supplied',
    input,
    source,
    valueCount,
    tokenIndex,
  });
}

export function* suppliedArgumentNames(state: ArgumentValues): IterableIterator<string> {
  for (const [name, argument,] of state.argumentStates) {
    if (argument.kind === 'supplied') {
      yield name;
    }
  }
}
