import {
  describe,
  expect,
  test,
} from 'bun:test';

import {
  count,
  flag,
  option,
  parsers,
  positional,
} from '../../src';
import { getArgumentDefinition } from '../../src/argument';

describe('built-in parsers on configured arguments', () => {
  test('repeatable required arguments retain their required presence', () => {
    const argument = option('tag', parsers.string, { required: true, repeatable: true });
    expect(getArgumentDefinition(argument)).toMatchObject({ presence: 'required', repeatable: true });
  });

  test('applies factory configuration without changing parser ownership', () => {
    const colorParser = parsers.enum(['auto', 'always', 'never']);
    const completion = () => ['auto'];
    const withDefault = option('color', colorParser, {
      global: true,
      default: 'auto',
      short: 'c',
      describe: 'Color mode',
      valueName: 'WHEN',
      valueHint: 'file',
      complete: completion,
      env: 'COLOR_MODE',
      hide: false,
    });
    const withoutDefault = option('fallback', colorParser);
    const parsedPositional = positional('port', parsers.integer);
    const verbose = count('verbose', {
      global: true,
      short: 'v',
      long: 'verbosity',
      aliases: ['details'],
      describe: 'Verbosity',
    });

    expect(getArgumentDefinition(withDefault)).toMatchObject({
      parser: colorParser,
      presence: 'default',
      defaultValue: 'auto',
      short: 'c',
      help: 'Color mode',
      valueName: 'WHEN',
      completionHint: 'file',
      completion,
      env: 'COLOR_MODE',
      hidden: false,
      global: true,
    });
    expect(getArgumentDefinition(withoutDefault)).toMatchObject({
      parser: colorParser,
      presence: 'optional',
      global: false,
    });
    expect(getArgumentDefinition(parsedPositional)).toMatchObject({
      parser: parsers.integer,
      presence: 'optional',
    });
    expect(
      getArgumentDefinition(
        option('optional-default', parsers.string, {
          default: 'value',
          numArgs: { min: 0, max: 1 },
        }),
      ),
    ).toMatchObject({
      defaultValue: 'value',
      minValues: 0,
      maxValues: 1,
    });
    expect(getArgumentDefinition(verbose)).toMatchObject({
      short: 'v',
      long: 'verbosity',
      aliases: ['details'],
      help: 'Verbosity',
      global: true,
    });
    expect(
      getArgumentDefinition(
        positional('input', parsers.string, {
          required: true,
          valueName: 'SOURCE',
        }),
      ),
    ).toMatchObject({
      presence: 'required',
      valueName: 'SOURCE',
    });
    expect(getArgumentDefinition(flag('quiet', { global: true, negated: true }))).toMatchObject({
      action: 'setFalse',
      defaultValue: true,
      global: true,
    });
  });

  test('sets an explicit long name and positional value label', () => {
    const output = option('output', parsers.string, { long: 'destination' });
    const input = positional('input', parsers.string, { valueName: 'SOURCE' });

    expect(getArgumentDefinition(output).long).toBe('destination');
    expect(getArgumentDefinition(input).valueName).toBe('SOURCE');
  });

  test('uses optional behavior unless required or defaulted', () => {
    const input = option('input');
    const definition = getArgumentDefinition(input);
    expect(definition.presence).toBe('optional');
    expect(definition.defaultValue).toBeUndefined();
  });

  test('does not expose fluent methods on configured arguments', () => {
    for (const argument of [option('value'), positional('input'), flag('enabled'), count('verbose')]) {
      expect(Reflect.ownKeys(argument)).toEqual([]);
      expect('required' in argument).toBe(false);
      expect('short' in argument).toBe(false);
      expect('hide' in argument).toBe(false);
      expect(Object.isFrozen(argument)).toBe(true);
    }
  });

  test('sets a default value', () => {
    const mode = option('mode', parsers.string, { default: 'safe' });
    expect(getArgumentDefinition(mode)).toMatchObject({
      presence: 'default',
      defaultValue: 'safe',
    });
  });
});
