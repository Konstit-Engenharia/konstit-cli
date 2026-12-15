import {
  expect,
  test,
} from 'bun:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';

import {
  command,
  flag,
  option,
  parsers,
  positional,
} from '../../src';
import { resolveDynamicCompletion } from '../../src/completion';
import { invoke } from '../../src/testing';

const report = command('report', {
  args: [
    option('format', parsers.enum(['text', 'json', { value: 'private', hide: true }]), { short: 'f' }),
    flag('mapped'),
    flag('internal'),
    option('file', parsers.string, { valueName: 'PATH' }),
    option('token', parsers.string, { sensitive: true }),
  ],
  requiresValue: [
    ['mapped', 'format', 'json'],
    ['internal', 'format', 'private'],
  ],
});

test('infers required values and corrects only the rejected token', () => {
  expect(report.repair(['--mapped']).map((r) => r.argv)).toEqual([['--mapped', '--format=json']]);
  expect(report.repair(['--mapped', '--format', 'text'])[0]?.argv).toEqual(['--mapped', '--format', 'json']);
  expect(report.repair(['--mapped', '--format=text'])[0]?.argv).toEqual(['--mapped', '--format=json']);
  expect(report.repair(['--format=bad']).map((r) => r.argv)).toEqual([['--format=text'], ['--format=json']]);
  expect(report.repair(['-f', 'bad'])[0]?.argv).toEqual(['-f', 'text']);
  expect(report.repair(['-f'])[0]?.argv).toEqual(['--format=text']);
  expect(report.repair(['-fbad'])).toEqual([]);
  expect(report.repair(['--internal'])).toEqual([]);
  expect(report.repairTemplates(['--internal'])).toEqual([]);
  expect(report.repairTemplates(['--token'])).toEqual([]);
});

test('handles positional choices, literals, booleans and exact primitive requirements', () => {
  const cli = command('tool', {
    args: [
      positional('kind', parsers.literal('app'), { required: true }),
      option('enabled', parsers.boolean, { requireEquals: true }),
      flag('local'),
      option('port', parsers.integer),
    ],
    requiresValue: [['local', 'port', 8080]],
  });
  expect(cli.repair([])[0]?.argv).toEqual(['app']);
  expect(cli.repair(['oops'])[0]?.argv).toEqual(['app']);
  expect(cli.repair(['app', '--enabled']).map((c) => c.argv)).toEqual([
    ['app', '--enabled=true'],
    ['app', '--enabled=false'],
  ]);
  expect(cli.repair(['app', '--local', '--'])[0]?.argv).toEqual(['app', '--local', '--port=8080', '--']);
  const complex = command('decode', {
    args: [flag('require'), option('value', parsers.json())],
    requiresValue: [['require', 'value', { x: 1 }]],
  });
  expect(complex.repair(['--require'])).toEqual([]);
});

test('leaves dynamic providers idle and rechecks static choices against custom validation', () => {
  const cli = command('tool', {
    args: [
      option('mode', parsers.custom('MODE', String, { completions: ['bad', 'ok'] }), {
        required: true,
        complete: () => {
          throw Error('provider');
        },
      }),
    ],
    validate: (args) => (args.mode === 'ok' ? undefined : { argumentName: 'mode', message: 'unsupported' }),
  });
  expect(cli.repair([]).map((c) => c.argv)).toEqual([['--mode=ok']]);
  expect(cli.repair(['--mode=bad'])).toEqual([]);
});

test('templates are separate from verified repairs and fill only their own slot', async () => {
  const cli = command('tool', {
    args: [
      flag('save'),
      flag('json'),
      option('file', parsers.string, { valueName: 'PATH' }),
      flag('stdout'),
      option('password', parsers.string, { sensitive: true }),
    ],
    groups: [{ name: 'output', members: ['stdout', 'file'] }],
    requires: [['save', 'json']],
    requiresGroup: [['save', 'output']],
  });
  const argv = ['--save', '--password=secret'];
  const [template,] = cli.repairTemplates(argv);
  expect(template?.argv).toEqual([...argv, '--json', '--file=<PATH>']);
  expect(template?.fill('a b=c')).toEqual([...argv, '--json', '--file=a b=c']);
  expect(template?.argv.at(-1)).toBe('--file=<PATH>');
  expect(cli.repair(argv).map((c) => c.argv)).toEqual([[...argv, '--json', '--stdout']]);
  const { stderr } = await invoke(cli, argv, { repair: 'suggest', diagnostics: 'json' });
  expect(stderr).not.toContain('secret');
  expect(JSON.parse(stderr).repairTemplates[0].input).toEqual({
    argumentName: 'file',
    index: 3,
    prefix: '--file=',
    placeholder: '<PATH>',
  });
  expect((await invoke(cli, argv, { repair: 'suggest' })).stderr).toContain('[edit] add --json, add --file=<PATH>');
  expect(report.repairTemplates(['--file'])[0]?.fill('x')).toEqual(['--file=x']);
  const input = command('tool', { args: [positional('path', parsers.string, { required: true })] });
  expect(input.repairTemplates(['--'])[0]?.fill('a b')).toEqual(['--', 'a b']);
  const callback = await invoke(input, [], {
    repair: () => {
      throw Error('template selected');
    },
  });
  expect(callback.exitCode).toBe(2);
});

test('reparses edited terminal input before dispatch', async () => {
  const calls: number[] = [];
  const cli = command('tool', {
    args: [option('port', parsers.integer, { required: true })],
    handler: ({ port }) => {
      calls.push(port);
    },
  });
  const stdin = Object.getOwnPropertyDescriptor(process, 'stdin')!;
  const stderr = Object.getOwnPropertyDescriptor(process, 'stderr')!;
  try {
    for (const value of ['invalid', '8080', '']) {
      const input = new PassThrough();
      const output = new PassThrough();
      Object.defineProperty(input, 'isTTY', { value: true });
      Object.defineProperty(output, 'isTTY', { value: true });
      Object.defineProperty(process, 'stdin', { value: input, configurable: true });
      Object.defineProperty(process, 'stderr', { value: output, configurable: true });
      output.on('data', (chunk) => {
        if (String(chunk).includes('Enter a number')) {
          queueMicrotask(() => input.write('1\n'));
        }
        if (!input.writableEnded && String(chunk).includes('Enter port')) {
          queueMicrotask(() => input.end(value + '\n'));
        }
      });
      expect(await cli.run({ argv: [], repair: 'interactive', stderr: () => {} })).toBe(value === '8080' ? 0 : 2);
    }
  } finally {
    Object.defineProperty(process, 'stdin', stdin);
    Object.defineProperty(process, 'stderr', stderr);
  }
  expect(calls).toEqual([8080]);
});

test('dynamic repairs respect cursor, filters, option boundaries and inline prefixes', async () => {
  const complete = async (argv: string[], cursor = argv.length - 1) =>
    (await resolveDynamicCompletion(report, argv, { cursor, repair: true })).candidates.map((c) => c.value);
  expect((await complete(['--mapped', '', '--format=text'], 1))[0]).toBe('--format=json');
  expect(await complete(['--mapped', '--format='])).toEqual(['--format=json']);
  expect(await complete(['--mapped', '-fj'])).toEqual(['-fjson']);
  expect(await complete(['--mapped', '--format', 't'])).toEqual([]);
  expect(await complete(['--mapped', '--format', ''])).toEqual(['json']);
  expect(await complete(['--mapped', '--', '--mappd'])).toEqual([]);
  expect(await complete(['--mappd'])).toEqual(['--mapped']);
  expect(await complete(['--tokn'])).toEqual([]);
  expect(await complete(['--internal', '--format='])).toEqual([]);
  expect(await complete(['--file', ''])).toEqual([]);
  expect((await resolveDynamicCompletion(report, ['--mappd'])).candidates).toEqual([]);
});

test('dynamic requests share the scanned scope and never dispatch or run validators', async () => {
  const child = command('lines', {
    args: [flag('mapped'), flag('headers'), option('labels'), flag('quiet')],
    groups: [{ name: 'source', members: ['headers', 'labels'] }],
    requiresGroup: [['mapped', 'source']],
    validate: () => {
      throw Error('validator');
    },
  });
  const cli = command('csv', { subcommands: [child] });
  const opts = { repair: true };
  expect((await resolveDynamicCompletion(cli, ['linnes'], opts)).candidates.map((c) => c.value)).toEqual(['lines']);
  expect(
    (await resolveDynamicCompletion(cli, ['lines', '--mapped', '--'], opts)).candidates.slice(0, 2).map((c) => c.value),
  ).toEqual(['--headers', '--labels']);
  const { stdout, stderr } = await invoke(cli, ['lines', '--mapped', ''], {
    env: { KONSTIT_CLI_COMPLETE: '1' },
    repair: () => {
      throw Error('selection');
    },
  });
  expect(stderr).toBe('');
  expect(stdout.startsWith(Buffer.from('--headers').toString('hex') + '\t')).toBe(true);
});

test('prioritizes required named inputs and preserves provider and configuration behavior', async () => {
  const cli = command('tool', {
    args: [
      flag('log'),
      option('mode', parsers.enum(['fast', 'slow']), { required: true, env: 'MODE' }),
      option('user', parsers.string, { complete: () => ['Ada'] }),
    ],
    requiresValue: [['log', 'user', 'other']],
  });
  const opts = { repair: true, env: {} };
  expect((await resolveDynamicCompletion(cli, [''], opts)).candidates[0]?.value).toBe('--mode=fast');
  expect((await resolveDynamicCompletion(cli, [''], { ...opts, env: { MODE: 'slow' } })).candidates[0]?.value).toBe(
    '--log',
  );
  expect((await resolveDynamicCompletion(cli, ['--log', '--user', ''], opts)).candidates[0]?.value).toBe('Ada');
  expect((await resolveDynamicCompletion(cli, ['--log', '--m'], opts)).candidates.map((c) => c.value)).toEqual([
    '--mode',
  ]);
});

test('uses an active value constraint even when a required or incomplete option fails first', () => {
  const cli = command('report', {
    args: [flag('mapped'), option('format', parsers.string, { required: true })],
    requiresValue: [['mapped', 'format', 'json']],
  });
  for (const argv of [['--mapped'], ['--mapped', '--format']]) {
    expect(cli.repair(argv).map((r) => r.argv)).toEqual([['--mapped', '--format=json']]);
    expect(cli.repairTemplates(argv)).toEqual([]);
  }
  const pair = command('tool', { args: [option('range', parsers.integer, { numArgs: 2 })] });
  expect(pair.repairTemplates(['--range', '1'])[0]?.fill('2')).toEqual(['--range', '1', '2']);
});

test('completion respects hidden targets and propagates unexpected errors from application metadata', async () => {
  const hidden = command('tool', {
    args: [flag('mapped'), option('key', parsers.string, { sensitive: true })],
    requiresValue: [['mapped', 'key', 'secret']],
  });
  const result = await resolveDynamicCompletion(hidden, ['--mapped', ''], { repair: true });
  expect(JSON.stringify(result.candidates)).not.toContain('secret');
  const expected = {
    toString() {
      throw Error('invalid metadata');
    },
  };
  const cli = command('tool', {
    args: [flag('mapped'), option('obj', parsers.json())],
    requiresValue: [['mapped', 'obj', expected]],
  });
  await assert.rejects(resolveDynamicCompletion(cli, ['--mapped', ''], { repair: true }), /invalid metadata/);
});

test('edits an equals-only input in place and preserves surrounding options', () => {
  const cli = command('save', {
    args: [flag('verbose'), option('path', parsers.string, { requireEquals: true, short: 'p' })],
  });
  for (const spelling of ['--path', '-p']) {
    const argv = ['--verbose', spelling];
    const [template,] = cli.repairTemplates(argv);
    expect(template?.argv).toEqual(['--verbose', '--path=<PATH>']);
    expect(template?.input.index).toBe(1);
    const filled = template!.fill('a=b c');
    expect(filled).toEqual(['--verbose', '--path=a=b c']);
    expect(cli.tryParse(filled).type).toBe('value');
  }
});
