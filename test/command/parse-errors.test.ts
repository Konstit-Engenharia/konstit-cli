import {
  describe,
  expect,
  test,
} from 'bun:test';
import {
  command,
  DisplayKind,
  ErrorKind,
  flag,
  option,
  parsers,
} from '../../src';
import { parse } from '../support/parse';

describe('parse errors and suggestions', () => {
  test('suggests close subcommand names and aliases', () => {
    const cli = command('tool', {
      subcommands: [command('clone', { aliases: ['copy'] })],
    });

    const name = cli.tryParse(['clne']);
    expect(name).toMatchObject({
      ok: false,
      error: { kind: ErrorKind.InvalidSubcommand },
    });
    if (!name.ok) {
      expect(name.error.message).toContain('clone');
    }

    const alias = cli.tryParse(['coppy']);
    if (!alias.ok) {
      expect(alias.error.message).toContain('copy');
    }
  });

  test('reports nested errors with inherited global context', () => {
    const cli = command('tool', {
      args: [flag('global', { global: true })],
      subcommands: [command('child', {
        args: [
          flag('switch', { short: 's' }),
          option('config', parsers.string, { short: 'c', requireEquals: true }),
        ],
        subcommands: [command('grand')],
      })],
    });

    expect(parse(cli, ['child', '--switch', '--config=value', 'grand']))
      .toMatchObject({ subcommand: { name: 'child' } });
    expect(parse(cli, ['child', '-s', '-cvalue', 'grand']))
      .toMatchObject({ subcommand: { name: 'child' } });

    for (
      const argv of [
        ['child', 'unknown'],
        ['child', '--unknown'],
        ['child', '-x'],
        ['child', '--config'],
        ['child', '-c'],
      ]
    ) {
      expect(cli.tryParse(argv).ok).toBe(false);
    }

    const help = cli.tryParse(['child', 'help', 'grand']);
    expect(help).toMatchObject({
      ok: true,
      type: 'display',
      kind: DisplayKind.Help,
    });
  });

  test('suggests argument aliases', () => {
    const cli = command('tool', {
      args: [flag('verbose', { aliases: ['verbosity'] })],
    });
    const result = cli.tryParse(['--verbosit']);
    expect(result).toMatchObject({
      ok: false,
      error: { kind: ErrorKind.UnknownArgument },
    });
    if (!result.ok) {
      expect(result.error.message).toContain('--verbosity');
    }
  });

  test('sanitizes carriage returns and tabs in public parse errors', () => {
    const result = command('safe').tryParse(['--bad\r\tvalue']);
    expect(result.type).toBe('error');
    if (result.type === 'error') {
      expect(result.error.message).toContain('\\r\\t');
    }
  });
});
