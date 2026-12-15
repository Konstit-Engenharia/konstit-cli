import {
  describe,
  expect,
  test,
} from 'bun:test';
import {
  command,
  DisplayKind,
  flag,
  parsers,
  positional,
} from '../../src';
import { parse } from '../support/parse';

describe('command definitions and registration', () => {
  test('rejects invalid command names and empty required subcommands', () => {
    const createCommand = command as unknown as (
      name: unknown,
      options?: Record<string, unknown>,
    ) => unknown;
    expect(() => createCommand(123)).toThrow(
      'Invalid command name: expected a string',
    );

    const subcommands = [] as ReturnType<typeof command>[];
    expect(() =>
      command('tool', {
        subcommands,
        subcommandRequired: true,
      })
    ).toThrow('must define at least one subcommand');
  });

  test('initializes a command from tuple options', async () => {
    const cli = command('tool', {
      version: '1.2.3',
      about: 'Tuple configured tool',
      args: [flag('verbose')],
      subcommands: [
        command('status', {
          visibleAliases: ['state'],
          aliases: ['s'],
          args: [flag('short')],
          handler: ({ short }) => short ? 7 : 0,
        }),
      ],
      inferSubcommands: true,
      defaultToHelp: true,
    });

    expect(cli.tryParse([])).toMatchObject({
      ok: true,
      type: 'display',
      kind: DisplayKind.Help,
    });
    expect(cli.tryParse(['--version'])).toMatchObject({
      ok: true,
      type: 'display',
      kind: DisplayKind.Version,
      output: 'tool 1.2.3\n',
    });
    expect(cli.renderHelp()).toContain('Tuple configured tool');
    expect(cli.renderHelp()).toContain('--verbose');
    expect(cli.renderHelp()).toContain('status (aliases: state)');
    expect(cli.renderHelp()).not.toContain('(aliases: s)');
    expect(parse(cli, ['--verbose', 'sta', '--short'])).toEqual({
      verbose: true,
      subcommand: {
        name: 'status',
        args: { short: true },
      },
    });
    expect(await cli.run(['s', '--short'])).toBe(7);

    expect(parse(command('defaults', { defaultToHelp: false }), [])).toEqual(
      {},
    );
  });

  test('exposes only terminal command operations', () => {
    const cli = command('tool', { args: [flag('verbose')] });

    expect(Object.keys(cli).sort()).toEqual([
      'parse',
      'renderHelp',
      'renderUsage',
      'repair',
      'repairTemplates',
      'run',
      'runParsed',
      'tryParse',
    ]);
    expect('arg' in cli).toBe(false);
    expect('handler' in cli).toBe(false);
    expect('subcommand' in cli).toBe(false);
    expect(Object.isFrozen(cli)).toBe(true);
  });

  test('rejects duplicate command and argument registrations', () => {
    expect(() => command('tool', { aliases: ['run', 'run'] })).toThrow(
      'Duplicate command alias',
    );
    expect(() => command('tool', { aliases: ['tool'] })).toThrow(
      'Duplicate command alias',
    );

    expect(() =>
      command('tool', {
        subcommands: [
          command('first', { aliases: ['shared'] }),
          command('shared'),
        ],
      })
    ).toThrow('Duplicate subcommand name or alias');
    expect(() =>
      command('tool', {
        subcommands: [
          command('first', { aliases: ['shared'] }),
          command('second', { aliases: ['shared'] }),
        ],
      })
    ).toThrow('Duplicate subcommand name or alias');

    expect(() =>
      command('tool', {
        args: [flag('same'), flag('same')] as never,
      })
    ).toThrow('Duplicate argument');
    expect(() =>
      command('tool', {
        args: [
          flag('first', { aliases: ['shared'] }),
          flag('second', { aliases: ['shared'] }),
        ],
      })
    ).toThrow('Duplicate long option');
    expect(() =>
      command('tool', {
        subcommands: [command('same'), command('same')] as never,
      })
    ).toThrow('Duplicate subcommand name or alias');
    expect(() =>
      command('tool', {
        subcommands: [
          command('first', { aliases: ['shared'] }),
          command('shared'),
        ],
      })
    ).toThrow('Duplicate subcommand name or alias');
    expect(() =>
      command('tool', {
        version: '1',
        args: [flag('revision', { short: 'V' })],
      })
    ).toThrow('Option \'-V\' is reserved');
    expect(() =>
      command('tool', {
        visibleAliases: ['shared'],
        aliases: ['shared'],
      })
    ).toThrow('Duplicate command alias');
  });

  test('rejects invalid positional and inherited global layouts', () => {
    expect(() =>
      command('tool', {
        args: [
          positional('optional'),
          positional('required', parsers.string, { required: true }),
        ],
      })
    )
      .toThrow('required positional cannot follow');

    const shortConflict = command('tool', {
      args: [flag('global', { short: 'g', global: true })],
      subcommands: [command('child', {
        args: [flag('local', { short: 'g' })],
      })],
    });
    expect(() => parse(shortConflict, ['child']))
      .toThrow('conflicts with inherited global');

    const longConflict = command('tool', {
      args: [flag('global', { aliases: ['shared'], global: true })],
      subcommands: [command('child', {
        args: [flag('local', { aliases: ['shared'] })],
      })],
    });
    expect(() => parse(longConflict, ['child']))
      .toThrow('conflicts with inherited global');
  });

  test('rejects zero-width positional arguments', () => {
    expect(() =>
      command('tool', {
        args: [positional('empty', parsers.string, { numArgs: 0 })],
      })
    )
      .toThrow('Positional \'empty\' must accept at least one value');
  });
});

export function _checkRequiredSubcommandTypes() {
  // @ts-expect-error required subcommands need a non-empty literal tuple
  command('empty-required', {
    subcommands: [],
    subcommandRequired: true,
  });
}
