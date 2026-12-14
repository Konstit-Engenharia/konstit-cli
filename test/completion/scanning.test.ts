import {
  describe,
  expect,
  test,
} from 'bun:test';
import {
  command,
  count,
  flag,
  option,
  parsers,
  positional,
} from '../../src';
import {
  resolveDynamicCompletion,
  type DynamicCompletionContext,
} from '../../src/completion/dynamic';

describe('option and subcommand scanning', () => {
  test('scans long and short switches, values, terminators, and stops', async () => {
    let context: DynamicCompletionContext | undefined;
    const cli = command('scan', {
      args: [
        flag('quiet', { short: 'q' }),
        flag('color', { negated: true }),
        count('verbose', { short: 'v' }),
        option('output', parsers.string, {
          short: 'o',
          complete: () => ['alpha', 'amber'],
        }),
        option('equal', parsers.string, { short: 'e', requireEquals: true }),
        option('pair', parsers.string, { numArgs: 2, valueTerminator: ';' }),
        option('query', parsers.string, {
          complete: (received) => {
            context = received;
            return ['done'];
          },
        }),
      ],
    });

    await resolveDynamicCompletion(cli, [
      '--pair',
      'one',
      ';',
      '--quiet',
      '--color',
      '-vv',
      '-o=alpha',
      '--equal',
      '-e',
      '--unknown',
      '-z',
      '--query',
      '',
    ]);

    expect(context?.values).toMatchObject({
      quiet: true,
      color: false,
      verbose: 2,
      output: 'alpha',
    });

    const stopped = await resolveDynamicCompletion(cli, [
      '--pair',
      'one',
      '--quiet',
      '--q',
    ]);
    expect(stopped.candidates.map(({ value }) => value)).toContain('--query');
  });

  test('handles the option terminator with and without a positional', async () => {
    const positionalCli = command('literal', {
      args: [positional('value', parsers.string, { valueHint: 'directory' })],
    });
    const positionalResult = await resolveDynamicCompletion(
      positionalCli,
      ['--', 'pa'],
    );
    expect(positionalResult.argument?.name).toBe('value');
    expect(positionalResult.valueHint).toBe('directory');

    const emptyResult = await resolveDynamicCompletion(
      command('literal'),
      ['--', 'pa'],
    );
    expect(emptyResult.argument).toBeUndefined();
  });

  test('resolves inferred subcommands and rejects ambiguous prefixes', async () => {
    const cli = command('tool', {
      version: '1.0.0',
      inferSubcommands: true,
      args: [option('config', parsers.string, { aliases: ['settings'] })],
      subcommands: [
        command('deploy', {
          about: 'Deploy code',
          visibleAliases: ['ship'],
          aliases: ['d'],
          args: [flag('force')],
        }),
        command('destroy'),
      ],
    });

    for (const token of ['deploy', 'ship', 'd', 'depl', 'shi']) {
      const result = await resolveDynamicCompletion(cli, [token, '']);
      expect(result.commandPath).toEqual(['tool', 'deploy']);
      expect(result.candidates.map(({ value }) => value)).toContain('--force');
    }

    const root = await resolveDynamicCompletion(cli, ['']);
    expect(root.candidates).toContainEqual({
      value: 'deploy',
      description: 'Deploy code',
    });
    expect(root.candidates.map(({ value }) => value)).toContain('ship');
    expect(root.candidates.map(({ value }) => value)).not.toContain('d');
    expect(root.candidates.map(({ value }) => value)).toContain('--settings');
    expect(root.candidates.map(({ value }) => value)).toContain('--version');

    const ambiguous = await resolveDynamicCompletion(cli, ['de', '']);
    expect(ambiguous.commandPath).toEqual(['tool']);
  });

  test('completes attached short values and handles non-value clusters', async () => {
    const cli = command('short', {
      args: [
        flag('verbose', { short: 'v' }),
        option('output', parsers.string, {
          short: 'o',
          complete: () => ['alpha', 'amber'],
        }),
        flag('hidden', { short: 'x', hide: true }),
      ],
    });

    expect(
      (await resolveDynamicCompletion(cli, ['-oal']))
        .candidates.map(({ value }) => value),
    ).toEqual(['-oalpha']);
    expect(
      (await resolveDynamicCompletion(cli, ['-o=am']))
        .candidates.map(({ value }) => value),
    ).toEqual(['-o=amber']);
    expect(
      (await resolveDynamicCompletion(cli, ['-voal']))
        .candidates.map(({ value }) => value),
    ).toEqual(['-voalpha']);
    expect((await resolveDynamicCompletion(cli, ['-v'])).argument).toBeUndefined();
    expect((await resolveDynamicCompletion(cli, ['-z'])).argument).toBeUndefined();
    expect((await resolveDynamicCompletion(cli, ['--verbose=yes'])).argument)
      .toBeUndefined();
  });

  test('allows negative and hyphen values while stopping ordinary values', async () => {
    let negative: DynamicCompletionContext | undefined;
    let hyphen: DynamicCompletionContext | undefined;
    const cli = command('values', {
      args: [
        option('number', parsers.integer, { allowNegativeNumbers: true }),
        option('pattern', parsers.string, { allowHyphenValues: true }),
        flag('force'),
        option('query', parsers.string, { complete: () => ['query'] }),
        option('negative', parsers.string, {
          allowNegativeNumbers: true,
          complete: (context) => {
            negative = context;
            return ['-20'];
          },
        }),
        option('hyphen', parsers.string, {
          allowHyphenValues: true,
          complete: (context) => {
            hyphen = context;
            return ['--literal'];
          },
        }),
      ],
    });

    await resolveDynamicCompletion(cli, ['--number', '-10', '--query', '']);
    await resolveDynamicCompletion(cli, ['--pattern', '--literal', '--query', '']);
    await resolveDynamicCompletion(cli, ['--negative', '-2']);
    await resolveDynamicCompletion(cli, ['--hyphen', '--l']);

    expect(negative?.current).toBe('-2');
    expect(hyphen?.current).toBe('--l');
  });
});
