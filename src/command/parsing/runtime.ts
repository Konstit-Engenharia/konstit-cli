import {
  validateConfigShape,
  type CommandConfig,
  type ParseOptions,
} from '../../configuration/shape.js';
import {
  commandError,
  suggestToken,
  suggestTokenCandidates,
} from '../../help/diagnostics.js';
import { createHelpDisplay } from '../../help/render.js';
import {
  collectDeprecation,
  getWarnings,
  setWarnings,
} from '../../result/deprecation.js';
import {
  CliError,
  DisplayKind,
  ErrorKind,
  type ParseOutcome,
  type ParseResult,
} from '../../result/error.js';
import {
  setValueSources,
  type TrackedValueSource,
} from '../../result/value-source.js';
import type { CommandDefinition } from '../schema.js';
import { getCommandDefinition } from '../store.js';
import { validateBuiltInCollisions } from '../validation/definition.js';
import {
  expandArgumentFiles,
  locateArgumentFileError,
} from './argument-files.js';
import {
  hasCommandLineInput,
  suppliedArgument,
} from './argument-state.js';
import {
  applyConfigValues,
  applyEnvironmentFallbacks,
  applyPromptValues,
  validateConfigForCommand,
} from './configuration.js';
import {
  parseLongOption,
  parseShortOptions,
} from './options.js';
import {
  applyValueRelations,
  collectOverrideTargets,
} from './relations.js';
import {
  deprecatedAliasMessage,
  initializeValues,
  refreshInheritedSources,
  trackedValueSource,
  validateGlobalArguments,
} from './state.js';
import {
  ambiguousSubcommandError,
  renderSubcommandHelp,
} from './subcommands.js';
import {
  ArgvCursor,
  wordScope,
} from './transitions.js';
import {
  DisplayRequest,
  type CollectingParseSession,
  type ColorMode,
  type CompleteParseSession,
  type GlobalBinding,
  type ParseState,
  type RunningParseSession,
} from './types.js';
import {
  reportValidationIssue,
  storePositionalValue,
  validateParsedValues,
} from './values.js';

export type { ColorMode } from './types.js';

export const outputColorModes = new WeakMap<object, ColorMode>();
export const jsonOutputModes = new WeakMap<object, boolean>();
export const externalCommandDefinitions = new WeakMap<object, ReadonlyMap<string, CommandDefinition>>();
export const overriddenArgumentTargets = new WeakMap<object, ReadonlyMap<string, ReadonlySet<string>>>();

export function parseConfigured<Value>(
  definition: CommandDefinition,
  argv: readonly string[],
  defaultColor: boolean,
  options: ParseOptions = {},
  promptValues?: Readonly<Record<string, string>>,
  templateInputs?: ReadonlyMap<number, string>,
): ParseOutcome<Value> {
  validateConfigShape(options.config);
  const expanded = options.argumentFiles === true ? expandArgumentFiles(definition, argv) : undefined;
  const session: CollectingParseSession = {
    defaultColor,
    ...(templateInputs ? { templateInputs } : {}),
    env: options.env ?? Bun.env,
    ...(promptValues === undefined ? {} : { promptValues }),
    warnings: [],
    validation: { phase: 'collecting', validators: [] },
  };
  try {
    const value = parseDefinition(
      definition,
      new ArgvCursor(expanded?.tokens ?? [...argv]),
      [definition.name],
      [],
      session,
      options.config,
    ) as Value;
    const completed = runDeferredValidators(session);
    const outcome = { ok: true, type: 'value', value } as const;
    if (session.externalCommands !== undefined) {
      externalCommandDefinitions.set(value as object, session.externalCommands);
    }
    if (session.overrideTargets !== undefined) {
      overriddenArgumentTargets.set(value as object, session.overrideTargets);
    }
    if (completed.colorMode !== undefined) {
      outputColorModes.set(outcome, completed.colorMode);
    }
    if (session.jsonRequested === true) {
      jsonOutputModes.set(outcome, true);
    }
    setWarnings(outcome, session.warnings);
    return outcome;
  } catch (error) {
    const failure = error instanceof CliError && expanded !== undefined
      ? locateArgumentFileError(error, expanded.origins)
      : error;
    if (session.colorMode !== undefined) {
      const target = failure instanceof DisplayRequest ? failure.outcome : failure;
      if (typeof target === 'object' && target !== null) {
        outputColorModes.set(target, session.colorMode);
      }
    }
    if (failure instanceof DisplayRequest) {
      return failure.outcome;
    }
    if (failure instanceof CliError) {
      if (session.externalCommands !== undefined) {
        externalCommandDefinitions.set(failure, session.externalCommands);
      }
      if (session.overrideTargets !== undefined) {
        overriddenArgumentTargets.set(failure, session.overrideTargets);
      }
      setWarnings(failure, session.warnings);
    }
    throw failure;
  }
}

function deferValidator(session: CollectingParseSession, validate: () => void): void {
  session.validation.validators.push(validate);
}

function runDeferredValidators(session: CollectingParseSession): CompleteParseSession {
  const running: RunningParseSession = {
    ...session,
    validation: {
      phase: 'running',
      validators: session.validation.validators,
    },
  };
  for (const validate of running.validation.validators) {
    validate();
  }
  return {
    ...running,
    validation: { phase: 'complete' },
  };
}

export function tryParseConfigured<Value>(
  definition: CommandDefinition,
  argv: readonly string[],
  defaultColor: boolean,
  options: ParseOptions = {},
  promptValues?: Readonly<Record<string, string>>,
  templateInputs?: ReadonlyMap<number, string>,
): ParseResult<Value> {
  try {
    return parseConfigured<Value>(definition, argv, defaultColor, options, promptValues, templateInputs);
  } catch (error) {
    if (error instanceof CliError) {
      const result = { ok: false, type: 'error', error } as const;
      setWarnings(result, getWarnings(error));
      return result;
    }
    throw error;
  }
}

function parseDefinition(
  definition: CommandDefinition,
  cursor: ArgvCursor,
  path: readonly string[],
  inheritedGlobals: readonly GlobalBinding[],
  session: CollectingParseSession,
  config: CommandConfig | undefined,
  hideStandardFlags = false,
): Record<string, unknown> {
  collectDeprecation(
    session.warnings,
    'command',
    definition.name,
    definition.deprecated,
    path,
  );
  const state: ParseState = {
    values: {},
    argumentStates: new Map(),
    session,
    hideStandardFlags,
  };
  const inheritedArguments = inheritedGlobals.map(({ argument }) => argument);
  initializeValues(definition, state);
  validateGlobalArguments(definition, inheritedGlobals);
  validateConfigForCommand(definition, config, path, state, inheritedGlobals);
  const localGlobals = definition.arguments
    .filter(({ global }) => global)
    .map((argument) => ({ argument, definition, state }));
  const globals = [...inheritedGlobals, ...localGlobals];

  const defaultChild = definition.defaultSubcommand === undefined
    ? undefined
    : definition.subcommands.find(({ name }) => name === definition.defaultSubcommand);
  const scope = wordScope(definition, inheritedArguments, defaultChild);
  function selectChild(child: CommandDefinition, spelling?: string): void {
    const childPath = [...path, child.name];
    collectDeprecation(
      session.warnings,
      'command',
      child.name,
      child.deprecated,
      childPath,
    );
    if (spelling !== undefined) {
      collectDeprecation(session.warnings, 'alias', spelling, deprecatedAliasMessage(child.deprecatedAliases, spelling), childPath);
    }
    state.subcommand = Object.freeze({
      name: child.name,
      args: parseDefinition(
        child,
        cursor,
        childPath,
        globals,
        session,
        config?.subcommands?.[child.name],
        hideStandardFlags || definition.hideStandardFlagsInSubcommandHelp,
      ),
    });
  }

  function resolveExternal(token: string): CommandDefinition | undefined {
    const external = session.templateInputs ? undefined : definition.externalSubcommand?.(token, cursor.remaining());
    if (external === undefined) {
      return undefined;
    }
    const child = getCommandDefinition(external);
    if (definition.subcommands.some(({ name }) => name === child.name)) {
      throw new TypeError(`External subcommand '${token}' resolved to declared subcommand '${child.name}'`);
    }
    validateBuiltInCollisions(child, globals.map(({ argument }) => argument));
    session.externalCommands ??= new Map();
    session.externalCommands.set([...path, child.name].join('\u0000'), child);
    return child;
  }

  scan: while (true) {
    const step = cursor.next(scope, 'parse', resolveExternal);
    if (step === undefined) {
      break;
    }
    const { token, index } = step;
    switch (step.kind) {
      case 'json':
        session.jsonRequested = true;
        break;
      case 'help':
        throw new DisplayRequest(createHelpDisplay(definition, path, inheritedArguments, { hideStandardFlags }));
      case 'version':
        throw new DisplayRequest({
          ok: true,
          type: 'display',
          kind: DisplayKind.Version,
          output: `${definition.name} ${definition.version}\n`,
        });
      case 'subcommand-help':
        throw new DisplayRequest(renderSubcommandHelp(
          definition,
          cursor.remaining(),
          index + 1,
          path,
          inheritedGlobals,
          hideStandardFlags,
        ));
      case 'long-option':
        parseLongOption(definition, cursor, index, token, path, state, inheritedGlobals);
        break;
      case 'short-options':
        parseShortOptions(definition, cursor, index, token, path, state, inheritedGlobals);
        break;
      case 'enter-default':
      case 'enter-child':
        selectChild(step.child, step.kind === 'enter-child' ? token : undefined);
        break scan;
      case 'ambiguous':
        throw ambiguousSubcommandError(
          step.commands,
          definition,
          token,
          path,
          inheritedArguments,
          index,
          cursor.positional(scope)?.sensitive === true,
        );
      case 'unexpected':
        throw commandError(
          definition.subcommands.length > 0 ? ErrorKind.InvalidSubcommand : ErrorKind.UnknownArgument,
          `unexpected argument '${token}'${suggestToken(token, definition, inheritedArguments)}`,
          definition,
          path,
          inheritedArguments,
          {
            tokenIndex: index,
            suggestions: suggestTokenCandidates(token, definition, inheritedArguments),
          },
        );
      case 'positional': {
        const { argument } = step;
        collectDeprecation(session.warnings, 'argument', argument.name, argument.deprecated, path, argument.name);
        storePositionalValue(
          argument,
          step.values,
          index,
          definition,
          path,
          state,
          inheritedArguments,
        );
        break;
      }
    }
  }
  if (state.subcommand === undefined && defaultChild !== undefined) {
    selectChild(defaultChild);
  }

  // Capture CLI presence before environment fallbacks and overrides can change it.
  const conflictingArgument = definition.argsConflictWithSubcommands && state.subcommand !== undefined
    ? definition.arguments.find((argument) => !argument.global && hasCommandLineInput(state, argument.name))
    : undefined;
  const subcommandConflict = conflictingArgument === undefined ? undefined : {
    argument: conflictingArgument,
    tokenIndex: suppliedArgument(state, conflictingArgument.name)?.tokenIndex,
  };
  const overriddenTargets = collectOverrideTargets(definition, state);
  if (overriddenTargets.size > 0) {
    // A cleared value looks absent to prompt discovery, even when its source was also cleared.
    session.overrideTargets ??= new Map();
    session.overrideTargets.set(path.join('\u0000'), overriddenTargets);
  }
  applyEnvironmentFallbacks(
    definition,
    state,
    path,
    inheritedArguments,
    overriddenTargets,
  );
  applyConfigValues(definition, config, path, state, inheritedGlobals);
  applyPromptValues(definition, session.promptValues, path, state, inheritedGlobals);
  applyValueRelations(definition, state, session.env, overriddenTargets);
  refreshInheritedSources(state.subcommand, localGlobals);
  validateParsedValues(
    definition,
    path,
    state,
    inheritedArguments,
    subcommandConflict,
  );
  if (
    definition.subcommands.length > 0
    || definition.externalSubcommand !== undefined
  ) {
    state.values['subcommand'] = state.subcommand;
  }
  for (const value of Object.values(state.values)) {
    if (Array.isArray(value)) {
      Object.freeze(value);
    }
  }
  const result = Object.freeze(state.values);
  const sources = new Map<string, TrackedValueSource>();
  for (const [name, argumentState,] of state.argumentStates) {
    const source = trackedValueSource(argumentState);
    if (source !== undefined) {
      sources.set(name, source);
    }
  }
  for (const { argument, state: inheritedState } of inheritedGlobals) {
    const source = trackedValueSource(inheritedState.argumentStates.get(argument.name));
    if (source !== undefined) {
      sources.set(argument.name, source);
    }
  }
  setValueSources(result, sources);
  const validate = definition.validate;
  if (validate !== undefined && !session.templateInputs) {
    // Ancestor configuration can update inherited value sources after a child is parsed.
    deferValidator(session, () => {
      const issue = validate(result as never);
      if (issue !== undefined) {
        reportValidationIssue(issue, definition, path, state, inheritedArguments);
      }
    });
  }
  return result;
}
