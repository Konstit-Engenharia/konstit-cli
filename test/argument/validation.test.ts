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
import {
  getArgumentDefinition,
  type ArgumentType,
} from '../../src/argument';

describe('argument definition validation', () => {
  test('validates conflicting declarative argument configurations', () => {
    const conflicting = {
      required: true,
      default: 'safe',
    } as never;
    expect(() => option('mode', parsers.string, conflicting)).toThrow(
      'cannot be required and have a default',
    );
    expect(() => positional('path', parsers.string, { global: true } as never)).toThrow(
      'Positional arguments cannot be global',
    );
    expect(() =>
      option(
        'trailing-option',
        parsers.string,
        { trailingVarArg: true } as never,
      )
    ).toThrow('Options cannot be trailing positional arguments');
    expect(() =>
      positional(
        'missing-positional',
        parsers.string,
        { defaultMissing: 'value' } as never,
      )
    ).toThrow('Positional arguments cannot configure defaultMissing');
    expect(() =>
      positional(
        'equals-positional',
        parsers.string,
        { requireEquals: true } as never,
      )
    ).toThrow('Positional arguments cannot require equals-form values');
    expect(() =>
      option(
        'repeatable-default',
        parsers.string,
        { repeatable: true, default: 'value' } as never,
      )
    ).toThrow('A repeatable argument cannot have a scalar default');
    expect(() =>
      positional(
        'trailing-default',
        parsers.string,
        { trailingVarArg: true, default: 'value' } as never,
      )
    ).toThrow('A trailing argument cannot have a scalar default');
    expect(() =>
      option(
        'multi-default',
        parsers.string,
        { numArgs: 2, default: 'value' } as never,
      )
    ).toThrow('A multi-value argument cannot have a scalar default');
    expect(() =>
      option(
        'ranged-default',
        parsers.string,
        { numArgs: { min: 1, max: 2 }, default: 'value' } as never,
      )
    ).toThrow('A multi-value argument cannot have a scalar default');
    expect(() =>
      option(
        'missing-count',
        parsers.string,
        { defaultMissing: 'value', numArgs: 1 } as never,
      )
    ).toThrow('defaultMissing cannot be combined with numArgs');
    expect(() => flag('verbose', { repeatable: true } as never)).toThrow(
      'flag arguments cannot configure repeatable',
    );
    expect(() => count('verbose', { numArgs: 2 } as never)).toThrow(
      'count arguments cannot configure numArgs',
    );
    expect(() =>
      positional(
        'named-positional',
        parsers.string,
        { required: true, short: 'p' } as never,
      )
    ).toThrow('positional arguments cannot configure short');
    expect(() =>
      option(
        'negated-option',
        parsers.string,
        { required: true, negated: true } as never,
      )
    ).toThrow('option arguments cannot configure negated');
    expect(() =>
      positional(
        'repeatable-trailing',
        parsers.string,
        { trailingVarArg: true, repeatable: true } as never,
      )
    ).toThrow('A trailing argument cannot be repeatable');
    expect(() =>
      positional(
        'counted-trailing',
        parsers.string,
        { trailingVarArg: true, numArgs: 2 } as never,
      )
    ).toThrow('A trailing argument cannot configure numArgs');
    expect(() =>
      positional(
        'strict-trailing',
        parsers.string,
        { trailingVarArg: true, allowHyphenValues: false } as never,
      )
    ).toThrow('A trailing argument must allow hyphen values');
  });

  test('rejects invalid declarative definitions at runtime', () => {
    expect(() => getArgumentDefinition({} as ArgumentType)).toThrow(
      'Expected an argument created by option(), positional(), flag(), colorFlag(), or count()',
    );

    expect(() => flag('verbose', { short: 'vv' } as never)).toThrow(
      'one UTF-16 character',
    );
    expect(() =>
      option('pair', parsers.string, {
        default: 'x',
        numArgs: 2,
      } as never)
    ).toThrow(
      'A multi-value argument cannot have a scalar default',
    );
    expect(() => option('value', parsers.string, { valueDelimiter: '::' } as never)).toThrow(
      'A value delimiter must be one character',
    );
    expect(() => option('value', parsers.string, { valueTerminator: '' } as never)).toThrow(
      'A value terminator cannot be empty',
    );
    expect(() =>
      positional('value', parsers.string, {
        default: 'x',
        trailingVarArg: true,
      } as never)
    ).toThrow(
      'A trailing argument cannot have a scalar default',
    );

    expect(() =>
      option('value', parsers.string, {
        default: 'x',
        repeatable: true,
      } as never)
    ).toThrow(
      'A repeatable argument cannot have a scalar default',
    );

    expect(() => option('value', parsers.string, { env: '' })).toThrow(
      'An environment variable name cannot be empty',
    );
    expect(() => option('not valid')).toThrow('Invalid argument name');
    expect(() => option('value', parsers.string, { long: '--invalid' })).toThrow(
      'Invalid argument name',
    );
    expect(() => option('value', parsers.string, { numArgs: -1 })).toThrow(
      'The minimum value count must be a non-negative integer',
    );
    expect(() => option('value', parsers.string, { numArgs: { min: 2, max: 1 } })).toThrow(
      'The maximum value count must be an integer at least equal to min',
    );
  });

  test('validates widened argument names, parsers, and option field types', () => {
    expect(() => option(1 as never)).toThrow('argument name must be a string');
    expect(() => flag({ toString: () => 'valid' } as never)).toThrow(
      'argument name must be a string',
    );
    expect(() => option('value', parsers.string, { long: 1 } as never)).toThrow('option \'long\' must be a string');

    const sparseCompletions: unknown[] = [];
    sparseCompletions.length = 1;

    for (
      const parser of [
        null,
        {},
        { label: 1, parse: () => '' },
        { label: 'VALUE', parse: 'invalid' },
        { label: 'VALUE', parse: () => '', completions: ['ok', 1] },
        { label: 'VALUE', parse: () => '', completions: sparseCompletions },
        { label: 'VALUE', parse: () => '', completionHint: 'database' },
        { label: 'VALUE', parse: () => '', choices: [null] },
        { label: 'VALUE', parse: () => '', ignoreCase: 'yes' },
      ]
    ) {
      expect(() => option('value', parser as never)).toThrow(/value parser/i);
      expect(() => positional('value', parser as never)).toThrow(/value parser/i);
    }

    for (
      const configuration of [
        null,
        [],
        { describe: 1 },
        { env: 1 },
        { hide: 'yes' },
        { global: 'yes' },
        { short: 1 },
        { aliases: ['valid', 1] },
        { valueName: 1 },
        { valueHint: 'database' },
        { complete: 'invalid' },
        { required: 'yes' },
        { repeatable: 'yes' },
        { numArgs: 'many' },
        { numArgs: { min: 'one' } },
        { numArgs: { min: 1, max: 'two' } },
        { numArgs: { min: 1, extra: 2 } },
        { valueDelimiter: 1 },
        { valueTerminator: 1 },
        { requireEquals: 'yes' },
        { allowHyphenValues: 'yes' },
        { allowNegativeNumbers: 'yes' },
      ]
    ) {
      expect(() => option('value', parsers.string, configuration as never)).toThrow();
    }
    expect(() => positional('value', parsers.string, { trailingVarArg: 'yes' } as never)).toThrow(
      'option \'trailingVarArg\' must be a boolean',
    );
    expect(() => flag('value', { negated: 'yes' } as never)).toThrow(
      'option \'negated\' must be a boolean',
    );
  });

  test('uses one non-dash UTF-16 character for short options', () => {
    expect(getArgumentDefinition(flag('valid', { short: '界' })).short).toBe(
      '界',
    );
    expect(() => flag('dash', { short: '-' } as never)).toThrow(
      'one UTF-16 character',
    );
    expect(() => flag('emoji', { short: '💥' } as never)).toThrow(
      'one UTF-16 character',
    );
  });
});
