import {
  expect,
  test,
} from 'bun:test';

import { resolveDynamicCompletion } from '../../src/completion.js';
import {
  command,
  ErrorKind,
  option,
  parsers,
  positional,
  validateConfig,
  type Infer,
  type ValueParser,
} from '../../src/index.js';

type Equal<Left, Right> = (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2 ? true : false;
type Expect<Value extends true> = Value;

const queues = parsers.enum(
  [
    { value: 'web', aliases: ['w'] },
    { value: 'api', describe: 'API workers' },
    { value: 'legacy', hide: true },
  ],
  { ignoreCase: true },
);
const workers = parsers.union(parsers.literal('auto'), parsers.integer);
const limits = parsers.record(queues, workers);
const cli = command('jobs', {
  args: [option('limits', limits, { repeatable: true, env: 'JOBS_LIMITS' }), positional('path', parsers.string)],
});

type Limits = { readonly web?: 'auto' | number; readonly api?: 'auto' | number; readonly legacy?: 'auto' | number; };
export type _Limits = Expect<Equal<typeof limits, ValueParser<Limits>>>;
export type _Occurrences = Expect<Equal<Infer<typeof cli>['limits'], readonly Limits[]>>;

export function _recordTypes() {
  // @ts-expect-error keys must parse to strings
  parsers.record(parsers.integer, parsers.string);
  // @ts-expect-error the value must be a parser
  parsers.record(parsers.string, 'integer');
  const result = limits.parse('web=4');
  // @ts-expect-error an individual queue can be absent
  result.api satisfies number | 'auto';
  // @ts-expect-error parsed records are immutable
  result.web = 1;
  // @ts-expect-error undeclared keys are excluded
  return result.unknown;
}

test('returns a frozen, sparse record with canonical keys and typed values', () => {
  const result = limits.parse('W=0,api=auto');
  expect(Object.isFrozen(limits)).toBe(true);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.getPrototypeOf(result)).toBeNull();
  expect(result).toEqual({ web: 0, api: 'auto' });
  expect(result.legacy).toBeUndefined();
  expect(limits.parse('legacy=2')).toEqual({ legacy: 2 });
  const labels = parsers.record(parsers.string, parsers.string);
  expect(labels.parse(' a = b=c,empty=')).toEqual({ ' a ': ' b=c', 'empty': '' });
  const names = labels.parse('__proto__=one,constructor=two,toString=three');
  expect(Object.entries(names)).toEqual([
    ['__proto__', 'one'],
    ['constructor', 'two'],
    ['toString', 'three'],
  ]);
  expect(() => labels.parse('__proto__=a,__proto__=b')).toThrow('duplicate record key');
});

test('rejects duplicates after key conversion, invalid key outputs and malformed entries', () => {
  expect(() => limits.parse('w=0,WEB=2')).toThrow('duplicate record key (item 2, key)');
  const trimmed = parsers.record(
    parsers.map(parsers.string, (raw) => raw.trim()),
    parsers.boolean,
  );
  expect(() => trimmed.parse('x=false, x =true')).toThrow('duplicate record key');
  expect(() => trimmed.parse(' =true')).toThrow('non-empty string key (item 1, key)');
  expect(() => parsers.record(parsers.integer as never, parsers.string).parse('1=x')).toThrow('non-empty string key');
  for (const input of ['', ',web=1', 'web=1,', 'web=1,,api=2']) {
    expect(() => limits.parse(input)).toThrow('non-empty list item');
  }
  for (
    const [input, valuePath,] of [
      ['web=1,missing', [2]],
      ['web=1,=2', [2, 'key']],
      ['web=1,other=2', [2, 'key']],
      ['web=1,W=2', [2, 'key']],
      ['web=1,api=', [2, 'value']],
    ] as const
  ) {
    expect(cli.tryParse(['--limits=api=1', '--limits', input])).toMatchObject({
      error: { kind: ErrorKind.InvalidValue, occurrence: 2, tokenIndex: 2, valuePath },
    });
  }
});

test('validates record options and child parsers at construction', () => {
  for (const options of [null, [], { separator: '' }, { keyValueSeparator: '' }, { keyValueSeparator: 1 }]) {
    expect(() => parsers.record(queues, workers, options as never)).toThrow(TypeError);
  }
  expect(() => parsers.record(queues, workers, { separator: '=', keyValueSeparator: '=>' })).toThrow(
    'must not contain',
  );
  expect(() => parsers.record(queues, workers, { maxItems: 0 })).toThrow('positive safe integer');
  expect(() => parsers.record(queues, workers, { maxItem: 1 } as never)).toThrow('Unknown record parser option');
  expect(() => parsers.record(null as never, workers)).toThrow('parser must be an object');
  expect(() => parsers.record(queues, null as never)).toThrow('parser must be an object');
});

test('honors multi-character separators, nested errors and per-record bounds', () => {
  const seen: number[] = [];
  const counts = parsers.list(
    parsers.map(parsers.integer, (n) => {
      seen.push(n);
      return n;
    }),
  );
  const options = { separator: '::', keyValueSeparator: '=>', maxItems: 2 };
  const parser = parsers.record(queues, counts, options);
  options.maxItems = 3;
  expect(() => parser.parse('web=>1,2::api=>3::legacy=>4')).toThrow('at most 2 items (item 3)');
  expect(seen).toEqual([1, 2, 3]);
  expect(parser.parse('web=>1,2::api=>3')).toEqual({ web: [1, 2], api: [3] });
  expect(() => parser.parse('web=>1,2::api=>3,x')).toThrow('item 2, value, item 2');
});

test('keeps one record per token across argv, environment and config', () => {
  expect(cli.parse(['--limits=web=4,api=auto', 'file', '--limits', 'web=2'])).toMatchObject({
    value: { limits: [{ web: 4, api: 'auto' }, { web: 2 }], path: 'file' },
  });
  expect(cli.parse([], { env: { JOBS_LIMITS: 'api=1' } })).toMatchObject({ value: { limits: [{ api: 1 }] } });
  const config = { values: { limits: ['web=1', 'api=2'] } };
  expect(validateConfig(cli, config).valid).toBe(true);
  expect(cli.parse([], { config, env: {} })).toMatchObject({ value: { limits: [{ web: 1 }, { api: 2 }] } });
  expect(validateConfig(cli, { values: { limits: 'web=1,w=2' } }).valid).toBe(false);
});

test('completes unused keys and active values without running custom key transformations', async () => {
  expect((await resolveDynamicCompletion(cli, ['--limits=W=1,'])).candidates).toEqual([
    { value: '--limits=W=1,api', description: 'API workers' },
  ]);
  expect(await resolveDynamicCompletion(cli, ['--limits', 'api=3,web=a'])).toMatchObject({
    current: 'a',
    candidates: [{ value: 'api=3,web=auto' }],
  });
  expect((await resolveDynamicCompletion(cli, ['--limits=bad,'])).candidates).toEqual([]);
  const keys = parsers.custom(
    'key',
    () => {
      throw new Error('unexpected parse');
    },
    { completions: ['a', 'b'] },
  );
  const flags = parsers.record(keys, parsers.boolean, { separator: '::', keyValueSeparator: '=>', maxItems: 2 });
  const app = command('tool', { args: [option('flags', flags), option('secret', limits, { sensitive: true })] });
  const complete = async (raw: string) => (await resolveDynamicCompletion(app, ['--flags', raw])).candidates;
  expect(await complete('a=>true::')).toEqual([{ value: 'a=>true::b' }]);
  expect(await complete('a=>true::b=>f')).toEqual([{ value: 'a=>true::b=>false' }]);
  expect(await complete('a=>true::b=>false::')).toEqual([]);
  expect((await resolveDynamicCompletion(app, ['--secret=web='])).candidates).toEqual([]);
  expect(app.tryParse(['--secret=web=private'])).toMatchObject({ error: { message: 'invalid value for \'--secret\'' } });
});

test('does not complete metadata-known duplicate record keys', async () => {
  const complete = async (raw: string) => (await resolveDynamicCompletion(cli, [`--limits=${raw}`])).candidates;

  expect(await complete('web=4,web=')).toEqual([]);
  expect(await complete('web=4,w=')).toEqual([]);
  expect(await complete('W=4,web=')).toEqual([]);
  expect((await complete('web=4,api=')).map(({ value }) => value)).toEqual(['--limits=web=4,api=auto']);
});

test('preserves unknown record key spellings for case-sensitive normalization', async () => {
  const seen: string[] = [];
  const keys = parsers.enum(['web', 'api'], {
    ignoreCase: true,
    normalizeUnknown(raw) {
      seen.push(raw);
      return raw === 'x' ? 'web' : raw === 'X' ? 'api' : raw;
    },
  });
  const app = command('jobs', { args: [option('limits', parsers.record(keys, parsers.boolean))] });
  const { candidates } = await resolveDynamicCompletion(app, ['--limits=x=true,X=f']);
  expect(seen).toEqual([]);
  expect(candidates).toEqual([{ value: '--limits=x=true,X=false' }]);
  expect(app.parse(['--limits=x=true,X=false'])).toMatchObject({ value: { limits: { web: true, api: false } } });
});
