import {
  describe,
  expect,
  test,
} from 'bun:test';

import {
  command,
  ErrorKind,
  flag,
  option,
  parsers,
} from '../../src';
import { parse } from '../support/parse';

describe('requirements and argument group conflicts', () => {
  test('does not require unused exclusive arguments', () => {
    const cli = command('tool', { args: [flag('one'), flag('two')], exclusive: ['one', 'two'] });
    expect(parse(cli, [])).toEqual({ one: false, two: false });
  });

  test('rejects duplicate conditional and group relations', () => {
    expect(() =>
      command('tool', {
        args: [flag('source'), flag('target')],
        requiredIfAny: [
          {
            conditions: [
              ['source', true],
              ['source', true],
            ],
            target: 'target',
          },
        ],
      } as never)
    ).toThrow('duplicate conditions');

    expect(() =>
      command('tool', {
        args: [flag('source'), flag('target')],
        groups: [
          { name: 'choice', members: ['source'] },
          { name: 'choice', members: ['target'] },
        ],
      } as never)
    ).toThrow('Duplicate argument group');
    expect(() =>
      command('tool', {
        args: [flag('source'), flag('target')],
        groups: [
          {
            name: 'choice',
            members: ['source'],
            requires: ['target', 'target'],
          },
        ],
      } as never)
    ).toThrow('duplicate requires');

    expect(() =>
      command('tool', {
        args: [flag('source')],
        groups: [{ name: 'choice', members: ['missing'] }],
      } as never)
    ).toThrow('references unknown argument \'missing\'');
  });

  test('matches relation values collected into arrays', () => {
    const cli = command('tool', {
      args: [option('mode', parsers.string, { repeatable: true }), option('config')],
      requiresIf: [['mode', 'prod', 'config']],
    });

    expect(cli.tryParse(['--mode', 'dev', '--mode', 'prod'])).toMatchObject({
      ok: false,
      error: { kind: ErrorKind.MissingDependency },
    });
  });

  test('reports all members in a non-multiple group conflict', () => {
    const cli = command('tool', {
      args: [flag('json'), flag('yaml')],
      groups: [{ name: 'format', members: ['json', 'yaml'] }],
    });

    const result = cli.tryParse(['--json', '--yaml']);
    expect(result).toMatchObject({
      ok: false,
      error: { kind: ErrorKind.ArgumentConflict },
    });
    if (!result.ok) {
      expect(result.error.message).toContain('--json, --yaml');
    }
  });
});
