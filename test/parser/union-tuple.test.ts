import {
  expect,
  test,
} from 'bun:test';

import {
  generateCompletion,
  resolveDynamicCompletion,
} from '../../src/completion.js';
import {
  command,
  describeCommand,
  ErrorKind,
  generateConfigSchema,
  option,
  parsers,
  positional,
  validateConfig,
  type Infer,
  type ValueParser,
} from '../../src/index.js';
import { invoke } from '../../src/testing.js';

type Equal<Left, Right> = (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2 ? true : false;
type Expect<Value extends true> = Value;

const auto = parsers.enum(
  [
    { value: 'auto', aliases: ['a'], describe: 'Automatic' },
    { value: 'internal', hide: true },
  ],
  { ignoreCase: true },
);
const workers = parsers.union(auto, parsers.range(1, 128, { integer: true }));
const queue = parsers.tuple([parsers.string, workers], { separator: ':' });
const cli = command('jobs', {
  args: [
    option('queue', queue, { repeatable: true, uniqueBy: ([name,]) => name, env: 'JOBS_QUEUE' }),
    positional('path', parsers.string),
  ],
});

type Workers = 'auto' | 'internal' | number;
export type _Workers = Expect<Equal<typeof workers, ValueParser<Workers>>>;
export type _Tuple = Expect<Equal<typeof queue, ValueParser<readonly [string, Workers]>>>;
export type _Queues = Expect<Equal<Infer<typeof cli>['queue'], readonly (readonly [string, Workers])[]>>;

export function _types() {
  // @ts-expect-error at least two alternatives are required
  parsers.union(parsers.integer);
  // @ts-expect-error alternatives must be parsers
  parsers.union(parsers.string, 'auto');
  // @ts-expect-error an empty tuple has no fields
  parsers.tuple([]);
  // @ts-expect-error every field must be a parser
  parsers.tuple([parsers.string, 42]);
  // @ts-expect-error defaults must match each tuple field
  option('queue', queue, { default: [1, 'auto'] });
}

test('tries alternatives in order, stops on success and accepts falsy values', () => {
  const seen: string[] = [];
  const fallback = parsers.custom('other', (input) => {
    seen.push(input);
    return input;
  });
  const parser = parsers.union(parsers.integer, parsers.boolean, fallback);
  expect(parser.parse('1')).toBe(1);
  expect(parser.parse('0')).toBe(0);
  expect(parser.parse('off')).toBe(false);
  expect(parser.parse('')).toBe('');
  expect(seen).toEqual(['']);
  expect(parsers.union(parsers.boolean, parsers.integer).parse('1')).toBe(true);
  expect(
    parsers
      .union(
        parsers.custom('missing', () => undefined),
        parsers.json(),
      )
      .parse('null'),
  ).toBeNull();
  expect(workers.parse('A')).toBe('auto');
  expect(workers.parse('internal')).toBe('internal');
  expect(() => workers.parse('129')).toThrow('expected one of: auto, 1..128');
  expect(() =>
    parsers
      .union(
        parsers.custom('bad', () => {
          throw new Error('private');
        }),
        parsers.integer,
      )
      .parse('x')
  ).toThrow(/^expected one of: bad, integer$/);
});

test('validates untyped parser declarations at construction', () => {
  expect(() => Reflect.apply(parsers.union, null, [])).toThrow('at least two');
  expect(() => parsers.union(parsers.integer, null as never)).toThrow('parser must be an object');
  for (const invalid of [null, [], 'a']) {
    expect(() => parsers.tuple(invalid as never)).toThrow('non-empty array');
  }
  expect(() => parsers.tuple(Array(2) as never)).toThrow('parser must be an object');
  expect(() => parsers.tuple([parsers.string], { separator: '' })).toThrow('non-empty string');
  expect(() => parsers.tuple([parsers.string], { maxItems: 1 } as never)).toThrow('Unknown tuple parser option');
});

test('snapshots fields, checks exact arity before conversion and freezes tuple output', () => {
  const calls: string[] = [];
  const fields: [ValueParser<string>, ValueParser<number>] = [
    parsers.custom('text', (raw) => {
      calls.push(raw);
      return raw;
    }),
    parsers.integer,
  ];
  const parser = parsers.tuple(fields, { separator: '::' });
  fields[0] = parsers.string;
  expect(() => parser.parse('missing')).toThrow('item 2');
  expect(() => parser.parse('foo::1::extra')).toThrow('item 3');
  expect(calls).toEqual([]);
  const result = parser.parse('::3');
  expect(result).toEqual(['', 3]);
  expect(Object.isFrozen(result)).toBe(true);
  expect(calls).toEqual(['']);
  expect(parsers.tuple([parsers.string, parsers.boolean]).parse(' a ,yes')).toEqual([' a ', true]);
  const single = parsers.tuple([parsers.integer]);
  expect(single.parse('1')).toEqual([1]);
  expect(() => single.parse('1,2')).toThrow('expected exactly 1 tuple field (item 2)');
});

test('treats each tuple as one value in argv, the environment and configuration', () => {
  expect(cli.parse(['--queue', 'web:4', 'file', '--queue=cron:A'])).toMatchObject({
    value: {
      path: 'file',
      queue: [
        ['web', 4],
        ['cron', 'auto'],
      ],
    },
  });
  expect(cli.parse([], { env: { JOBS_QUEUE: 'web:2' } })).toMatchObject({ value: { queue: [['web', 2]] } });
  const config = { values: { queue: ['web:2', 'cron:auto'] } };
  expect(validateConfig(cli, config).valid).toBe(true);
  expect(cli.parse([], { config, env: {} })).toMatchObject({
    value: {
      queue: [
        ['web', 2],
        ['cron', 'auto'],
      ],
    },
  });
  expect(cli.tryParse(['--queue', 'web:4', '--queue=web:auto'])).toMatchObject({
    error: { kind: ErrorKind.InvalidValue },
  });
});

test('reports nested tuple locations, arity and repeated occurrences with redaction', async () => {
  for (
    const [input, position,] of [
      ['q', 2],
      ['q:3:4', 3],
      ['q:bad', 2],
    ] as const
  ) {
    expect(cli.tryParse(['--queue=x:1', '--queue', input])).toMatchObject({
      error: { kind: ErrorKind.InvalidValue, occurrence: 2, tokenIndex: 2, valuePath: [position] },
    });
  }
  const nested = command('nested', {
    args: [
      option('batch', parsers.list(parsers.pair(parsers.string, queue))),
      option('secret', queue, { sensitive: true }),
    ],
  });
  const result = await invoke(nested, ['--batch=k=x:1,v=y:bad'], { diagnostics: 'json' });
  expect(JSON.parse(result.stderr)).toMatchObject({ valuePath: [2, 'value', 2] });
  for (const failure of [
    nested.tryParse(['--secret=x:private']),
    cli.tryParse([], { env: { JOBS_QUEUE: 'x:private' } }),
  ]) {
    expect(failure.type).toBe('error');
    if (failure.type === 'error') {
      expect(failure.error.valuePath).toBeUndefined();
      expect(failure.error.output).not.toContain('private');
    }
  }
});

test('merges visible union suggestions in order without restricting the config schema to an enum', async () => {
  const combined = parsers.union(workers, parsers.enum(['auto', 'other']));
  const app = command('tool', {
    args: [
      option('mode', combined),
      option(
        'filtered',
        parsers.refine(combined, (v) => v !== 'auto'),
      ),
    ],
  });
  expect(combined.completions).toEqual(['auto', 'other']);
  expect(Object.isFrozen(combined.completions)).toBe(true);
  expect(describeCommand(app).arguments[0]?.parser?.completions).toEqual(['auto', 'other']);
  expect(JSON.stringify(generateConfigSchema(app))).not.toContain('"enum"');
  const script = generateCompletion(app, 'bash');
  expect(script).toContain('auto');
  expect(script).not.toContain('internal');
  expect((await resolveDynamicCompletion(app, ['--mode', ''])).candidates).toEqual([
    { value: 'auto', description: 'Automatic' },
    { value: 'other' },
  ]);
  expect((await resolveDynamicCompletion(app, ['--filtered', ''])).candidates).toEqual([{ value: 'other' }]);
});

test('completes the active tuple field and compound alternatives without parsing partial input', async () => {
  expect(await resolveDynamicCompletion(cli, ['--queue=web:A'])).toMatchObject({
    current: 'A',
    candidates: [{ value: '--queue=web:auto', description: 'Automatic' }],
  });
  expect((await resolveDynamicCompletion(cli, ['--queue=web:2:'])).candidates).toEqual([]);
  const tuple = parsers.tuple([parsers.string, parsers.list(auto)], { separator: '::' });
  const choices = parsers.union(tuple, parsers.enum(['q::auto,all']), parsers.path({ kind: 'file' }));
  const app = command('tool', { args: [option('choice', choices)] });
  expect(await resolveDynamicCompletion(app, ['--choice', 'q::auto,a'])).toMatchObject({
    current: 'q::auto,a',
    valueHint: 'file',
    candidates: [{ value: 'q::auto,auto', description: 'Automatic' }, { value: 'q::auto,all' }],
  });
  expect((await resolveDynamicCompletion(app, ['--choice=::A'])).candidates).toEqual([
    { value: '--choice=::auto', description: 'Automatic' },
  ]);
});
