import {
  expect,
  test,
} from 'bun:test';

import {
  command,
  flag,
  option,
  parsers,
  positional,
} from '../../src';

const csv = command('csv', {
  subcommands: [
    command('lines', {
      args: [
        positional('path', parsers.string, { required: true }),
        flag('mapped'),
        flag('json'),
        flag('headers'),
        option('headers-json'),
        flag('hidden', { hide: true }),
      ],
      groups: [{ name: 'source', members: ['headers', 'headers-json', 'hidden'] }],
      requires: [['mapped', 'json']],
      requiresGroup: [['mapped', 'source']],
      handler: () => 0,
    }),
  ],
});

test('chains spelling corrections and dependencies without guessing option values', () => {
  const argv = ['linnes', 'data.csv', '--mappd'];
  expect(csv.repair(argv)).toEqual([
    {
      argv: ['lines', 'data.csv', '--mapped', '--json', '--headers'],
      cost: 4,
      edits: [
        { type: 'replace', index: 0, token: 'lines' },
        { type: 'replace', index: 2, token: '--mapped' },
        { type: 'insert', index: 3, token: '--json' },
        { type: 'insert', index: 4, token: '--headers' },
      ],
    },
  ]);
  expect(argv).toEqual(['linnes', 'data.csv', '--mappd']);
  expect(csv.repair(['lines', '--mapped', '--', '-data'])[0]?.argv).toEqual([
    'lines',
    '--mapped',
    '--json',
    '--headers',
    '--',
    '-data',
  ]);
  expect(csv.repair(['lines', '--mapped'])).toEqual([]);
  expect(csv.repair(['lines', 'data.csv'])).toEqual([]);
  expect(csv.repair(['--help'])).toEqual([]);
  expect(csv.repair(['lines', 'data.csv', '--mapped'], { argumentFiles: true })).toEqual([]);
});

test('ranks alternatives by edit count and respects custom validation', () => {
  const cli = command('tool', {
    args: [flag('first'), flag('second'), flag('third'), flag('extra')],
    groups: [{ name: 'pick', members: ['first', 'second', 'third'], required: true }],
    requires: [['first', 'extra']],
    validate: (args) => (args.third ? { argumentName: 'third', message: 'unavailable' } : undefined),
  });
  expect(cli.repair([]).map((r) => r.argv)).toEqual([['--second'], ['--first', '--extra']]);
});

test('uses parser positions for conflicting flags, never removing a value', async () => {
  const cli = command('tool', {
    args: [flag('foo'), flag('bar'), option('text', parsers.string, { allowHyphenValues: true })],
    conflicts: [['foo', 'bar']],
  });
  const argv = ['--text', '--foo', '--foo', '--bar'];
  expect(cli.repair(argv).map((r) => r.argv)).toEqual([argv.slice(0, 3), ['--text', '--foo', '--bar']]);
  let message = '';
  expect(
    await cli.run({
      argv,
      repair: 'suggest',
      stderr: (text) => {
        message += text;
      },
    }),
  ).toBe(2);
  expect(message).toContain('remove --bar');
});

test('keeps inline values private in diagnostics and intact in argv', async () => {
  const cli = command('tool', { args: [option('name'), option('password', parsers.string, { sensitive: true })] });
  const argv = ['--nme=private=1', '--password=secret'];
  expect(cli.repair(argv)[0]?.argv).toEqual(['--name=private=1', '--password=secret']);
  expect(cli.repair(['--passwrd=secret'])).toEqual([]);
  let message = '';
  const stderr = (text: string) => {
    message += text;
  };
  await cli.run({ argv, stderr, repair: 'suggest' });
  expect(message).toContain('replace argument 1 with --name');
  expect(message).not.toContain('private');
  message = '';
  await cli.run({ argv, stderr, repair: 'interactive', diagnostics: 'json' });
  expect(JSON.parse(message).repairs).toEqual([{ cost: 1, edits: [{ type: 'replace', index: 0, token: '--name' }] }]);
  expect(message).not.toContain('secret');
  expect(message).not.toContain('private');
});

test('requires explicit selection before dispatch', async () => {
  let calls = 0;
  const cli = command('tool', {
    args: [flag('debug')],
    handler: () => {
      calls++;
    },
  });
  const options = { argv: ['--debg'], stderr: () => {} };
  expect(await cli.run({ ...options, repair: () => undefined })).toBe(2);
  expect(await cli.run({ ...options, repair: () => 0, signal: AbortSignal.abort() })).toBe(2);
  expect(await cli.run({ ...options, argv: ['--unrelated'], repair: 'suggest' })).toBe(2);
  expect(calls).toBe(0);
  expect(
    await cli.run({ ...options, repair: (choices) => choices.findIndex((item) => item.argv[0] === '--debug') }),
  ).toBe(0);
  expect(calls).toBe(1);
});

test('skips configuration failures, external scopes and ambiguous short clusters', () => {
  const cli = command('tool', {
    args: [flag('debug', { short: 'd', global: true })],
    externalSubcommand: (name) => (name === 'other' ? command('other') : undefined),
  });
  expect(cli.repair([], { config: { values: { oops: true } } })).toEqual([]);
  expect(cli.repair(['other', '--oops'])).toEqual([]);
  expect(cli.repair(['-dx'])).toEqual([]);
});

test('stops at depth and result limits and skips previously visited invocations', () => {
  const chain = command('tool', {
    args: [flag('a'), flag('b'), flag('c'), flag('d'), flag('e'), flag('f'), flag('g'), flag('h')],
    requires: [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'd'],
      ['d', 'e'],
      ['e', 'f'],
      ['f', 'g'],
      ['g', 'h'],
    ],
  });
  expect(chain.repair(['--a'])).toEqual([]);
  const many = command('tool', {
    args: [flag('a'), flag('b'), flag('c'), flag('d'), flag('e'), flag('f')],
    groups: [{ name: 'letters', members: ['a', 'b', 'c', 'd', 'e', 'f'], required: true }],
  });
  expect(many.repair([])).toHaveLength(5);
  const conflict = command('tool', {
    args: [flag('a'), flag('b'), flag('c')],
    requires: [['a', 'b']],
    conflicts: [['b', 'c']],
  });
  expect(conflict.repair(['--a', '--c']).map((r) => r.argv)).toEqual([['--a', '--b']]);
});

test('accepts an explicit terminal choice', async () => {
  const { PassThrough } = await import('node:stream');
  const input = new PassThrough();
  const output = new PassThrough();
  let transcript = '';
  output.setEncoding('utf8').on('data', (chunk) => {
    transcript += chunk;
  });
  Object.defineProperty(input, 'isTTY', { value: true });
  Object.defineProperty(output, 'isTTY', { value: true });
  const stdin = Object.getOwnPropertyDescriptor(process, 'stdin')!;
  const stderr = Object.getOwnPropertyDescriptor(process, 'stderr')!;
  Object.defineProperty(process, 'stdin', { value: input, configurable: true });
  Object.defineProperty(process, 'stderr', { value: output, configurable: true });
  try {
    const cli = command('tool', { args: [flag('debug')], handler: ({ debug }) => (debug ? 0 : 1) });
    const running = cli.run({ argv: ['--debg'], repair: 'interactive' });
    input.end('1\n');
    expect(await running).toBe(0);
    expect(transcript).toContain('replace argument 1 with --debug');
  } finally {
    Object.defineProperty(process, 'stdin', stdin);
    Object.defineProperty(process, 'stderr', stderr);
  }
});

test('renders chained additions and excludes switches that reset other inputs', async () => {
  let text = '';
  expect(
    await csv.run({
      argv: ['lines', 'example.csv', '--mapped'],
      repair: 'suggest',
      stderr: (chunk) => {
        text += chunk;
      },
    }),
  ).toBe(2);
  expect(text).toContain('add --json, add --headers');
  const tool = command('tool', { args: [flag('reset'), flag('verbose')], overrides: [['reset', 'verbose']] });
  expect(tool.repair(['--rese', '--verbose'])).toEqual([]);
});
