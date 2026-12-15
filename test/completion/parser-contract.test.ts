import {
  describe,
  expect,
  test,
} from 'bun:test';

import {
  command,
  count,
  ErrorKind,
  flag,
  option,
  parsers,
  positional,
} from '../../src';
import {
  resolveDynamicCompletion,
  type DynamicCompletionContext,
} from '../../src/completion';

test('replays default child options after a pending value and keeps absolute error indices', async () => {
  const leaf = command('paint', {
    args: [
      option('level', parsers.integer),
      positional('colors', parsers.enum(['blue', 'red']), { numArgs: 2, valueDelimiter: ',' }),
      positional('output', parsers.enum(['stdout', 'file'])),
    ],
  });
  const cli = command('tool', {
    args: [option('tag', parsers.string, { numArgs: { min: 1 } })],
    subcommands: [command('draw', { subcommands: [leaf], defaultSubcommand: 'paint' })],
  });
  const prefix = ['--tag', 'one', 'draw', '--level'];
  expect(cli.tryParse([...prefix, 'bad'])).toMatchObject({
    error: { tokenIndex: 4, commandPath: ['tool', 'draw', 'paint'] },
  });
  const words = [...prefix, '2', 'blue,red'];
  expect(await resolveDynamicCompletion(cli, [...words, 's'])).toMatchObject({
    commandPath: ['tool', 'draw', 'paint'],
    candidates: [{ value: 'stdout' }],
  });
  expect(cli.parse([...words, 'stdout'])).toMatchObject({
    value: {
      tag: ['one'],
      subcommand: { args: { subcommand: { args: { level: 2, colors: ['blue', 'red'], output: 'stdout' } } } },
    },
  });
});

test('completes the same delimited positional fragment before and after the option boundary', async () => {
  const paint = command('paint', {
    args: [positional('colors', parsers.enum(['blue', 'red']), { repeatable: true, valueDelimiter: '📎' })],
  });
  const wrapper = command('tool', { subcommands: [paint], defaultSubcommand: 'paint' });
  for (const cli of [paint, wrapper]) {
    for (const prefix of [[], ['--']]) {
      expect(await resolveDynamicCompletion(cli, [...prefix, 'blue📎r'])).toMatchObject({
        current: 'r',
        candidates: [{ value: 'blue📎red' }],
      });
      expect(cli.tryParse([...prefix, 'blue📎red']).ok).toBe(true);
    }
  }
});

type ScannerAgreement = 'shared rule' | 'intentional difference';

interface ScannerRule {
  readonly agreement: ScannerAgreement;
  readonly name: string;
  readonly parseArgv: readonly string[];
  readonly completionArgv: readonly string[];
  readonly parseExpected: object;
  readonly completionExpected: {
    readonly argument: string;
    readonly values: object;
    readonly rawValues?: object;
  };
}

const scannerRules: readonly ScannerRule[] = [
  {
    agreement: 'shared rule',
    name: 'long options accept a separate value',
    parseArgv: ['--mode', 'safe'],
    completionArgv: ['--mode', 'safe', '--query', ''],
    parseExpected: { ok: true, type: 'value', value: { mode: 'safe' } },
    completionExpected: {
      argument: 'query',
      values: { mode: 'safe' },
      rawValues: { mode: ['safe'] },
    },
  },
  {
    agreement: 'shared rule',
    name: 'long options accept an equals value',
    parseArgv: ['--mode=fast'],
    completionArgv: ['--mode=fast', '--query', ''],
    parseExpected: { ok: true, type: 'value', value: { mode: 'fast' } },
    completionExpected: {
      argument: 'query',
      values: { mode: 'fast' },
      rawValues: { mode: ['fast'] },
    },
  },
  {
    agreement: 'shared rule',
    name: 'short switches can be clustered',
    parseArgv: ['-qvv'],
    completionArgv: ['-qvv', '--query', ''],
    parseExpected: {
      ok: true,
      type: 'value',
      value: { quiet: true, verbose: 2 },
    },
    completionExpected: {
      argument: 'query',
      values: { quiet: true, verbose: 2 },
    },
  },
  {
    agreement: 'shared rule',
    name: 'long aliases store values under the canonical name',
    parseArgv: ['--profile', 'fast'],
    completionArgv: ['--profile', 'fast', '--query', ''],
    parseExpected: { ok: true, type: 'value', value: { mode: 'fast' } },
    completionExpected: {
      argument: 'query',
      values: { mode: 'fast' },
      rawValues: { mode: ['fast'] },
    },
  },
  {
    agreement: 'shared rule',
    name: 'double dash disables option recognition',
    parseArgv: ['--', '--mode'],
    completionArgv: ['--', '--mode', ''],
    parseExpected: {
      ok: true,
      type: 'value',
      value: { literal: ['--mode'], mode: undefined },
    },
    completionExpected: {
      argument: 'literal',
      values: { literal: ['--mode'], mode: undefined },
      rawValues: { literal: ['--mode'] },
    },
  },
  {
    agreement: 'shared rule',
    name: 'negative numbers remain option values',
    parseArgv: ['--number', '-7'],
    completionArgv: ['--number', '-7', '--query', ''],
    parseExpected: { ok: true, type: 'value', value: { number: -7 } },
    completionExpected: {
      argument: 'query',
      values: { number: -7 },
      rawValues: { number: ['-7'] },
    },
  },
  {
    agreement: 'shared rule',
    name: 'value delimiters split values consistently',
    parseArgv: ['--tag=a,b'],
    completionArgv: ['--tag=a,b', '--query', ''],
    parseExpected: { ok: true, type: 'value', value: { tag: ['a', 'b'] } },
    completionExpected: {
      argument: 'query',
      values: { tag: ['a', 'b'] },
      rawValues: { tag: ['a', 'b'] },
    },
  },
  {
    agreement: 'intentional difference',
    name: 'completion ignores an unknown long option while parsing rejects it',
    parseArgv: ['--unknown'],
    completionArgv: ['--unknown', '--query', ''],
    parseExpected: {
      ok: false,
      type: 'error',
      error: { kind: ErrorKind.UnknownArgument },
    },
    completionExpected: {
      argument: 'query',
      values: { mode: undefined, quiet: false, verbose: 0 },
    },
  },
  {
    agreement: 'intentional difference',
    name: 'completion keeps an invalid partial raw value while parsing rejects it',
    parseArgv: ['--number', 'not-an-integer'],
    completionArgv: ['--number', 'not-an-integer', '--query', ''],
    parseExpected: {
      ok: false,
      type: 'error',
      error: { kind: ErrorKind.InvalidValue },
    },
    completionExpected: {
      argument: 'query',
      values: { number: undefined },
      rawValues: { number: ['not-an-integer'] },
    },
  },
  {
    agreement: 'intentional difference',
    name: 'completion retains a known cluster prefix while parsing rejects the suffix',
    parseArgv: ['-qz'],
    completionArgv: ['-qz', '--query', ''],
    parseExpected: {
      ok: false,
      type: 'error',
      error: { kind: ErrorKind.UnknownArgument },
    },
    completionExpected: {
      argument: 'query',
      values: { quiet: true },
    },
  },
];

describe('parser and completion scanner contract', () => {
  test('[shared rule] a clustered option owns the suffix even when it starts with another short flag', async () => {
    const cli = command('tool', {
      args: [
        count('verbose', { short: 'v' }),
        option('mode', parsers.enum(['verbose', 'visual']), { short: 'm', requireEquals: true }),
        positional('tail', parsers.string, { allowHyphenValues: true }),
      ],
    });
    for (const prefix of ['-vvm', '-vvm=']) {
      const result = await resolveDynamicCompletion(cli, [`${prefix}vi`]);
      expect(result.candidates).toEqual([{ value: `${prefix}visual` }]);
      expect(cli.parse([`${prefix}visual`])).toMatchObject({ value: { verbose: 2, mode: 'visual' } });
    }
    expect(cli.tryParse(['-vvm'])).toMatchObject({ error: { kind: ErrorKind.NoEquals } });
    expect(cli.tryParse(['-vvm='])).toMatchObject({ error: { kind: ErrorKind.InvalidValue } });
    expect(cli.tryParse(['-vz'])).toMatchObject({ error: { kind: ErrorKind.UnknownArgument } });
    expect(cli.parse(['-zv'])).toMatchObject({ value: { tail: '-zv', verbose: 0 } });
  });

  test('[intentional difference] completion keeps help as positional input when the parser displays help', async () => {
    const cli = command('tool', {
      args: [
        positional('files', parsers.string, {
          repeatable: true,
          complete: ({ rawValues }) => rawValues['files'] ?? [],
        }),
      ],
      subcommands: [command('run')],
    });
    expect(cli.tryParse(['help'])).toMatchObject({ type: 'display' });
    const result = await resolveDynamicCompletion(cli, ['help', '']);
    expect(result.candidates).toContainEqual({ value: 'help' });
  });

  test('[shared rule] an attached value preserves the full Unicode delimiter across completion and parsing', async () => {
    const cli = command('paint', {
      args: [option('tag', parsers.enum(['blue', 'red']), { short: 't', repeatable: true, valueDelimiter: '📎' })],
    });
    for (const prefix of ['--tag=', '-t', '-t=']) {
      const result = await resolveDynamicCompletion(cli, [`${prefix}blue📎r`]);
      expect(result.current).toBe('r');
      expect(result.candidates).toEqual([{ value: `${prefix}blue📎red` }]);
      expect(cli.tryParse(result.candidates.map(({ value }) => value))).toMatchObject({
        value: { tag: ['blue', 'red'] },
      });
    }
  });

  test('[shared rule] a default child replays the option after a pending parent value ends', async () => {
    const cli = command('tool', {
      args: [option('tag', parsers.string, { numArgs: { min: 1, max: 3 }, valueTerminator: 'end' })],
      defaultSubcommand: 'group',
      subcommands: [
        command('group', {
          defaultSubcommand: 'run',
          subcommands: [command('run', { args: [option('mode', parsers.enum(['fast', 'safe']))] })],
        }),
      ],
    });
    for (const argv of [['--tag=a'], ['--tag', 'a', 'end'], ['--tag', 'a', 'b', 'c']]) {
      const result = await resolveDynamicCompletion(cli, [...argv, '--mode', 's']);
      expect(result.commandPath).toEqual(['tool', 'group', 'run']);
      expect(result.candidates).toEqual([{ value: 'safe' }]);
      expect(cli.tryParse([...argv, '--mode', 'safe'])).toMatchObject({
        value: {
          tag: argv.length === 4 ? ['a', 'b', 'c'] : ['a'],
          subcommand: { name: 'group', args: { subcommand: { name: 'run', args: { mode: 'safe' } } } },
        },
      });
    }
  });

  for (const rule of scannerRules) {
    test(`[${rule.agreement}] ${rule.name}`, async () => {
      let observed: DynamicCompletionContext | undefined;
      const record = (context: DynamicCompletionContext) => {
        observed = context;
        return ['candidate'];
      };
      const cli = command('contract', {
        args: [
          option('mode', parsers.enum(['fast', 'safe']), {
            short: 'm',
            aliases: ['profile'],
          }),
          option('number', parsers.integer, {
            short: 'n',
            allowNegativeNumbers: true,
          }),
          option('tag', parsers.string, {
            repeatable: true,
            valueDelimiter: ',',
          }),
          flag('quiet', { short: 'q' }),
          count('verbose', { short: 'v' }),
          option('query', parsers.string, { complete: record }),
          positional('literal', parsers.string, {
            repeatable: true,
            complete: record,
          }),
        ],
      });

      expect(cli.tryParse(rule.parseArgv)).toMatchObject(rule.parseExpected);

      const result = await resolveDynamicCompletion(cli, rule.completionArgv);
      expect(result.argument?.name).toBe(rule.completionExpected.argument);
      if (observed === undefined) {
        throw new Error(`Completion provider did not run for '${rule.name}'`);
      }
      expect(observed.values).toMatchObject(rule.completionExpected.values);
      if (rule.completionExpected.rawValues !== undefined) {
        expect(observed.rawValues).toMatchObject(rule.completionExpected.rawValues);
      }
    });
  }

  test('[shared rule] double dash ends options and terminates the active positional', async () => {
    const diff = command('diff', {
      args: [
        positional('revisions', parsers.string, {
          numArgs: { min: 0, max: 2 },
          valueName: 'REV',
          valueTerminator: '--',
        }),
        positional('paths', parsers.string, {
          trailingVarArg: true,
          valueName: 'PATH',
          valueHint: 'file',
        }),
      ],
    });

    expect(diff.renderHelp()).toContain('Usage: diff [REV] [REV] [--] [PATH]...');
    for (const revisions of [[], ['HEAD'], ['HEAD', 'HEAD~1']]) {
      expect(diff.tryParse([...revisions, '--', 'src/', '--help'])).toEqual({
        ok: true,
        type: 'value',
        value: { revisions: revisions.length === 0 ? undefined : revisions, paths: ['src/', '--help'] },
      });
      const completion = await resolveDynamicCompletion(diff, [...revisions, '--', 'src']);
      expect(completion.argument?.name).toBe('paths');
      expect(completion.valueHint).toBe('file');
    }
  });

  test('[shared rule] a unique inferred subcommand selects the same child', async () => {
    let observed: DynamicCompletionContext | undefined;
    const cli = command('contract', {
      inferSubcommands: true,
      subcommands: [
        command('remote', {
          args: [
            flag('child'),
            option('query', parsers.string, {
              complete: (context) => {
                observed = context;
                return [];
              },
            }),
          ],
        }),
        command('remove'),
      ],
    });

    expect(cli.tryParse(['remot', '--child'])).toMatchObject({
      ok: true,
      type: 'value',
      value: {
        subcommand: {
          name: 'remote',
          args: { child: true },
        },
      },
    });
    const result = await resolveDynamicCompletion(cli, ['remot', '--child', '--query', '']);
    expect(result.commandPath).toEqual(['contract', 'remote']);
    expect(observed?.values).toMatchObject({ child: true });
  });
});
