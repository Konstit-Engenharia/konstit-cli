import {
  describe,
  expect,
  test,
} from 'bun:test';
import {
  colorFlag,
  command,
  DisplayKind,
  ErrorKind,
  flag,
} from '../../src';
import { parse } from '../support/parse';

describe('built-in help and version options', () => {
  test('can disable the generated help subcommand', () => {
    const cli = command('tool', {
      subcommands: [command('status')],
      disableHelpSubcommand: true,
    });

    expect(cli.renderHelp()).not.toContain('  help');
    expect(cli.tryParse(['help', 'status'])).toMatchObject({
      ok: false,
      error: { kind: ErrorKind.InvalidSubcommand },
    });
  });

  test('rejects subcommands that collide with generated help', () => {
    expect(() =>
      command('tool', {
        subcommands: [command('help')],
      })
    ).toThrow('Subcommand name or alias \'help\' conflicts');
    expect(() =>
      command('tool', {
        subcommands: [command('status', { aliases: ['help'] })],
      })
    ).toThrow('Subcommand name or alias \'help\' conflicts');

    const disabled = command('tool', {
      disableHelpSubcommand: true,
      subcommands: [command('help')],
    });
    expect(disabled.tryParse(['help'])).toMatchObject({ ok: true, type: 'value' });
  });

  test('rejects every built-in version spelling', () => {
    expect(() =>
      command('tool', {
        version: '1',
        args: [flag('revision', { short: 'V' })],
      })
    ).toThrow('reserved');
    expect(() => command('tool', { version: '1', args: [flag('version')] }))
      .toThrow('reserved');
    expect(() =>
      command('tool', {
        version: '1',
        args: [flag('revision', { aliases: ['version'] })],
      })
    ).toThrow('reserved');
  });

  test('validates built-in flag collisions when flags are enabled', () => {
    expect(() =>
      command('tool', {
        disableHelpFlag: false,
        args: [flag('help')],
      })
    ).toThrow('Option \'--help\' is reserved');

    expect(() =>
      command('tool', {
        version: '1',
        disableVersionFlag: false,
        args: [flag('version')],
      })
    ).toThrow('Option \'--version\' is reserved');
  });

  test('validates built-in collisions with inherited global arguments', () => {
    expect(() =>
      command('tool', {
        disableHelpFlag: true,
        args: [flag('help', { global: true })],
        subcommands: [command('child')],
      })
    )
      .toThrow('Help flags conflict');

    expect(() =>
      command('tool', {
        disableVersionFlag: true,
        args: [flag('version', { global: true })],
        subcommands: [command('child', { version: '1' })],
      })
    )
      .toThrow('Version flags conflict');
  });

  test('can require an argument or show help', () => {
    const cli = command('tool', {
      args: [flag('verbose')],
      defaultToHelp: true,
    });

    expect(cli.tryParse([])).toMatchObject({
      ok: true,
      type: 'display',
      kind: DisplayKind.Help,
    });
    expect(parse(cli, ['--verbose']).verbose).toBe(true);

    const nested = command('repo', {
      args: [colorFlag('color')],
      subcommands: [command('status')],
      subcommandRequired: true,
      defaultToHelp: true,
    });
    expect(nested.tryParse([], { env: { NO_COLOR: '1' } })).toMatchObject({
      ok: true,
      type: 'display',
      kind: DisplayKind.Help,
    });
    expect(nested.tryParse(['--no-color'], { env: { NO_COLOR: '1' } })).toMatchObject({
      ok: false,
      error: { kind: ErrorKind.MissingSubcommand },
    });
    expect(parse(nested, ['status'])).toMatchObject({
      subcommand: { name: 'status' },
    });
  });
});
