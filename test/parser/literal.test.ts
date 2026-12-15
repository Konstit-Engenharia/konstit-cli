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
  generateConfigSchema,
  option,
  parsers,
  positional,
  validateConfig,
  type Infer,
  type ValueParser,
} from '../../src/index.js';

type Equal<Left, Right> = (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2 ? true : false;
type Expect<Value extends true> = Value;

const auto = parsers.literal('auto');
const workers = parsers.union(auto, parsers.range(1, 128, { integer: true }));
const queue = parsers.tuple([parsers.string, workers], { separator: ':' });
const cli = command('jobs', {
  args: [
    option('queue', queue, { repeatable: true }),
    option('format', parsers.literal(2), { required: true, env: 'JOBS_FORMAT' }),
    positional('mode', auto),
  ],
  examples: [{ args: { format: 2, mode: 'auto' } }],
});

export type _Auto = Expect<Equal<typeof auto, ValueParser<'auto'>>>;
export type _Workers = Expect<Equal<typeof workers, ValueParser<'auto' | number>>>;
export type _Queue = Expect<Equal<Infer<typeof cli>['queue'], readonly (readonly [string, 'auto' | number])[]>>;
export type _Format = Expect<Equal<Infer<typeof cli>['format'], 2>>;
export type _Mode = Expect<Equal<Infer<typeof cli>['mode'], 'auto' | undefined>>;

export function _literalTypes() {
  // @ts-expect-error undefined marks a missing value
  parsers.literal(undefined);
  // @ts-expect-error objects have no canonical CLI spelling
  parsers.literal({ value: 'auto' });
  // @ts-expect-error a default must match the inferred literal
  option('mode', auto, { default: 'manual' });
  // @ts-expect-error the literal has a numeric output
  option('format', parsers.literal(2), { default: '2' });
}

test('matches exact strings and returns the declared primitive without coercing the input', () => {
  expect(auto.parse('auto')).toBe('auto');
  for (const input of ['Auto', 'AUTO', ' auto', 'auto ', 'auto\n']) {
    expect(() => auto.parse(input)).toThrow('expected literal "auto"');
  }
  const count: ValueParser<42n> = parsers.literal(42n);
  const disabled: ValueParser<false> = parsers.literal(false);
  const empty: ValueParser<null> = parsers.literal(null);
  expect(count.parse('42')).toBe(42n);
  expect(disabled.parse('false')).toBe(false);
  expect(empty.parse('null')).toBeNull();
  expect(parsers.literal('42').parse('42')).toBe('42');
  expect(parsers.literal(1.5).parse('1.5')).toBe(1.5);
  expect(() => count.parse('42n')).toThrow();
  expect(() => disabled.parse('0')).toThrow();
  expect(() => parsers.literal(2).parse('02')).toThrow();
  expect(() => parsers.literal(2).parse(2 as never)).toThrow();
});

test('rejects unsupported definitions before converting them to text', () => {
  for (const invalid of [
    undefined,
    NaN,
    Infinity,
    -Infinity,
    Symbol('auto'),
    ['auto'],
    { toString: () => 'auto' },
    () => 'auto',
  ]) {
    expect(() => parsers.literal(invalid as never)).toThrow('A literal must be');
  }
});

test('uses exact raw spellings in configuration, examples and environment fallbacks', () => {
  const config = { values: { format: '2', mode: 'auto' } };
  expect(cli.parse([], { config, env: {} })).toMatchObject({ value: { format: 2, mode: 'auto' } });
  expect(cli.parse(['--queue=api:auto', '--queue=web:4'], { env: { JOBS_FORMAT: '2' } })).toMatchObject({
    value: {
      format: 2,
      queue: [
        ['api', 'auto'],
        ['web', 4],
      ],
    },
  });
  expect(validateConfig(cli, { values: { format: '02' } }).valid).toBe(false);
  expect(generateConfigSchema(cli).properties.values.properties['format']).toMatchObject({
    anyOf: [
      { type: 'string', enum: ['2'] },
      { type: 'array', items: { type: 'string', enum: ['2'] } },
    ],
  });
  expect(cli.renderHelp()).toContain('jobs auto --format 2');
  expect(() =>
    command('bad', {
      args: [option('mode', auto)],
      examples: [{ args: { mode: 'manual' } } as never],
    })
  ).toThrow('Invalid example');
});

test('preserves literal metadata and completes nested alternatives', async () => {
  expect(Object.isFrozen(auto)).toBe(true);
  expect(Object.isFrozen(auto.completions)).toBe(true);
  expect(Object.isFrozen(auto.choices?.[0])).toBe(true);
  expect(describeCommand(cli).arguments[1]?.parser).toMatchObject({
    label: '2',
    completions: ['2'],
    choices: [{ value: '2' }],
  });
  expect(generateCompletion(cli, 'bash')).toContain('auto');
  expect((await resolveDynamicCompletion(cli, ['--queue=api:a'])).candidates).toEqual([{ value: '--queue=api:auto' }]);
  expect((await resolveDynamicCompletion(cli, ['--queue=api:A'])).candidates).toEqual([]);
  expect((await resolveDynamicCompletion(cli, ['--format', ''])).candidates).toEqual([{ value: '2' }]);
});

test('matches empty and control strings without suggesting invalid shell words', async () => {
  for (const raw of ['', 'line\nbreak', 'a\tb']) {
    const parser = parsers.literal(raw);
    const app = command('tool', { args: [option('token', parser)] });
    expect(parser.parse(raw)).toBe(raw);
    expect(parser.label).toBe(JSON.stringify(raw));
    expect((await resolveDynamicCompletion(app, ['--token', ''])).candidates).toEqual([]);
  }
});

test('redacts sensitive literals from generated output, automatic suggestions and parse diagnostics', async () => {
  const app = command('tool', { args: [option('token', parsers.literal('private'), { sensitive: true })] });
  expect(app.renderHelp()).not.toContain('private');
  expect(JSON.stringify(describeCommand(app))).not.toContain('private');
  expect(JSON.stringify(generateConfigSchema(app))).not.toContain('private');
  expect(generateCompletion(app, 'bash')).not.toContain('private');
  expect((await resolveDynamicCompletion(app, ['--token', ''])).candidates).toEqual([]);
  expect(app.tryParse(['--token=wrong'])).toMatchObject({ error: { message: 'invalid value for \'--token\'' } });
});
