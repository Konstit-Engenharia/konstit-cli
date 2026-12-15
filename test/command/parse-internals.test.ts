import {
  describe,
  expect,
  test,
} from 'bun:test';

import type { ParseState } from '../../src/command/parsing/types';
import type { CommandDefinition } from '../../src/command/schema';

import {
  colorFlag,
  command,
  DisplayKind,
  flag,
  option,
  parsers,
  renderMarkdown,
} from '../../src';
import {
  ArgumentAction,
  getArgumentDefinition,
  type ArgumentDefinition,
} from '../../src/argument';
import { getCommandDefinition } from '../../src/command';
import { parseConfigured } from '../../src/command/parse';
import {
  copyArgumentState,
  decideArgumentSource,
  defaultArgument,
  environmentPolicy,
  markArgumentConfigFile,
  suppliedArgumentNames,
  transitionArgumentState,
  type ArgumentValues,
} from '../../src/command/parsing/argument-state';
import { applyConfigValues } from '../../src/command/parsing/configuration';
import { setCommandDefinition } from '../../src/command/store';
import { validateCommandRelations } from '../../src/command/validation/relations';
import { generateCompletion } from '../../src/completion';
import { resolveDynamicCompletion } from '../../src/completion/dynamic';

function definitionWithArguments(...args: ArgumentDefinition[]): CommandDefinition {
  return { ...getCommandDefinition(command('tool')), arguments: args };
}

describe('internal parser invariants', () => {
  test('lower-priority sources respect unparsed, implicit and supplied arguments', () => {
    const argument = getArgumentDefinition(option('value', parsers.string, { env: 'VALUE' }));
    const state: ArgumentValues = { values: {}, argumentStates: new Map() };
    const env = { kind: 'env', overridden: false } as const;
    const config = { kind: 'config', overridden: false, env: {} } as const;
    const prompt = { kind: 'prompt' } as const;
    const actions = () => [env, config, prompt].map((source) => decideArgumentSource(state, argument, source));

    transitionArgumentState(state, 'value', defaultArgument);
    expect(actions()).toEqual(['apply', 'apply', 'apply']);
    expect(decideArgumentSource(state, argument, { ...env, overridden: true })).toBe('overridden');
    expect(decideArgumentSource(state, argument, { ...config, env: { VALUE: 'child' } })).toBe('keep-env');
    transitionArgumentState(state, 'value', environmentPolicy);
    expect(actions()).toEqual(['apply', 'keep-env', 'keep-env']);
    transitionArgumentState(state, 'value', { kind: 'unparsed', input: 'env' });
    expect(actions()).toEqual(['apply', 'keep-env', 'keep-env']);
    transitionArgumentState(state, 'value', { kind: 'supplied', input: 'config', valueCount: 1 });
    expect(actions()).toEqual(['apply', 'keep-config', 'keep-supplied']);

    markArgumentConfigFile(state, 'value', 'config.json');
    const copied: ArgumentValues = { values: {}, argumentStates: new Map() };
    copyArgumentState(state, copied, 'value');
    transitionArgumentState(state, 'value', { kind: 'supplied', input: 'cli', valueCount: 1 });
    expect(actions()).toEqual(['keep-cli', 'keep-cli', 'keep-cli']);
    expect(copied.argumentStates.get('value')).toMatchObject({ input: 'config', configFile: 'config.json' });
    transitionArgumentState(state, 'value', { kind: 'clear' });
    copyArgumentState(state, copied, 'value');
    expect([...suppliedArgumentNames(copied)]).toEqual([]);
  });

  test('ignores unknown config bindings when applying values to an internal definition', () => {
    const state: ParseState = {
      values: {},
      argumentStates: new Map(),
      session: { defaultColor: false, env: {}, warnings: [], validation: { phase: 'collecting', validators: [] } },
      hideStandardFlags: false,
    };
    applyConfigValues(definitionWithArguments(), { values: { unknown: 'ignored' } }, ['tool'], state, []);
    expect(state.values).toEqual({});
  });

  test('stops parsing and completion scanning at an undefined runtime token', async () => {
    const cli = command('tool', { args: [flag('verbose', { short: 'v' })] });
    const argv = [undefined, '--unknown'] as unknown as string[];
    expect(cli.parse(argv)).toMatchObject({ type: 'value', value: { verbose: false } });
    const result = await resolveDynamicCompletion(cli, [...argv, '']);
    expect(result.candidates).toContainEqual({ value: '--verbose' });
  });

  test('ignores an override whose target is absent from an internal definition', () => {
    const definition = {
      ...definitionWithArguments(getArgumentDefinition(flag('clear'))),
      overrides: [{ source: 'clear', target: 'missing' }],
    };
    expect(parseConfigured(definition, ['--clear'], false)).toMatchObject({ type: 'value', value: { clear: true } });
  });

  test('renders internal help actions and validates version actions', () => {
    const argument = getArgumentDefinition(flag('display'));
    for (const action of [ArgumentAction.Help, ArgumentAction.HelpShort, ArgumentAction.HelpLong]) {
      expect(parseConfigured(definitionWithArguments({ ...argument, action }), ['--display'], false)).toMatchObject({
        type: 'display',
        kind: DisplayKind.Help,
        output: expect.stringContaining('Usage:'),
      });
    }
    const version = definitionWithArguments({ ...argument, action: ArgumentAction.Version });
    expect(() => parseConfigured(version, ['--display'], false)).toThrow(
      'Command \'tool\' must define a version for \'--display\'',
    );
    expect(parseConfigured({ ...version, version: '1.2.3' }, ['--display'], false)).toEqual({
      ok: true,
      type: 'display',
      kind: DisplayKind.Version,
      output: 'tool 1.2.3\n',
    });
  });

  test('rejects non-switch actions and missing value parsers', () => {
    const invalidSwitch = { ...getArgumentDefinition(flag('value')), action: ArgumentAction.Set };
    expect(() => parseConfigured(definitionWithArguments(invalidSwitch), ['--value'], false)).toThrow(
      'Action \'set\' is not a switch action',
    );
    const missingParser = { ...getArgumentDefinition(option('value')), parser: undefined };
    expect(() => parseConfigured(definitionWithArguments(missingParser), ['--value', 'text'], false)).toThrow(
      'Argument \'value\' has no value parser',
    );
  });

  test('detects a collection shape changed while parsing an occurrence', () => {
    const argument = {
      ...getArgumentDefinition(option('value')),
      parser: parsers.custom('VALUE', (raw) => {
        if (raw === 'second') {
          argument.repeatable = true;
        }
        return raw;
      }),
    };
    expect(() => parseConfigured(definitionWithArguments(argument), ['--value', 'first', '--value', 'second'], false)).toThrow(
      'Internal parser state for \'value\' is not an array',
    );
  });

  test('skips a conditional default target that disappears during validation', () => {
    const definition = definitionWithArguments(
      getArgumentDefinition(flag('source')),
      getArgumentDefinition(flag('target')),
    );
    let reads = 0;
    const rule = {
      source: 'source',
      get target() {
        reads += 1;
        return reads <= 2 ? 'target' : 'missing';
      },
      value: true,
    };
    expect(() => validateCommandRelations({ defaultIf: [rule] }, definition)).not.toThrow();
    expect(reads).toBeGreaterThan(2);
  });

  test('honors NO_COLOR when config evaluation changes the environment', () => {
    const previous = Bun.env['NO_COLOR'];
    delete Bun.env['NO_COLOR'];
    const argument = { ...getArgumentDefinition(colorFlag('color')) };
    delete argument.env;
    let reads = 0;
    const values = {
      get color() {
        reads += 1;
        if (reads === 2) {
          Bun.env['NO_COLOR'] = '';
        }
        return true;
      },
    };
    try {
      expect(parseConfigured(definitionWithArguments(argument), [], false, { config: { values } })).toMatchObject({
        type: 'value',
        value: { color: false },
      });
    } finally {
      if (previous === undefined) {
        delete Bun.env['NO_COLOR'];
      } else {
        Bun.env['NO_COLOR'] = previous;
      }
    }
  });
});

test('documents unnamed internal options and omits their completion values', () => {
  const cli = command('tool');
  const argument = { ...getArgumentDefinition(option('value', parsers.enum(['first-choice', 'second-choice']))) };
  delete argument.long;
  setCommandDefinition(cli, definitionWithArguments(argument));
  expect(renderMarkdown(cli)).toContain('syntax value');
  expect(generateCompletion(cli, 'zsh')).not.toContain('first-choice');
});
