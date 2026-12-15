import {
  expect,
  test,
} from 'bun:test';

import {
  dynamicCompletionEnvironment,
  resolveDynamicCompletion,
} from '../../src/completion.js';
import {
  command,
  flag,
  option,
  parsers,
  positional,
} from '../../src/index.js';
import { invoke } from '../../src/testing.js';

const steps = parsers.enum(
  ['trim', { value: 'upper', aliases: ['up'], describe: 'Uppercase' }, { value: 'unsafe', hide: true }],
  {
    ignoreCase: true,
  },
);
const transform = parsers.pair(parsers.list(parsers.integer), parsers.list(steps, { maxItems: 2 }));
const cli = command('plan', {
  args: [
    flag('verbose', { short: 'v' }),
    option(
      'transform',
      parsers.map(
        parsers.refine(transform, () => true),
        ({ value }) => value,
      ),
      {
        short: 't',
        repeatable: true,
        valueDelimiter: ';',
      },
    ),
  ],
});

test('preserves attached and delimited prefixes while completing the last nested item', async () => {
  for (
    const [argv, expected,] of [
      [['--transform', '1,2=trim,U'], '1,2=trim,upper'],
      [['--transform=1,2=trim,U'], '--transform=1,2=trim,upper'],
      [['-vt1,2=trim,U'], '-vt1,2=trim,upper'],
      [['-t=0=upper;1,2=trim,U'], '-t=0=upper;1,2=trim,upper'],
    ] as const
  ) {
    const result = await resolveDynamicCompletion(cli, argv);
    expect(result.current).toBe('U');
    expect(result.candidates).toEqual([{ value: expected, description: 'Uppercase' }]);
    expect(Object.isFrozen(result.candidates[0])).toBe(true);
  }
  const { candidates } = await resolveDynamicCompletion(cli, ['-t', '1=trim,x'], { filter: false });
  expect(candidates.map(({ value }) => value)).toEqual(['1=trim,trim', '1=trim,upper']);
});

test('sends full values and leaf descriptions over the dynamic shell protocol', async () => {
  const result = await invoke(cli, ['--transform', '1,2=trim,u'], { env: { [dynamicCompletionEnvironment]: '1' } });
  const encode = (value: string) => Buffer.from(value).toString('hex');
  expect(result.stdout).toBe(`${encode('1,2=trim,upper')}\t${encode('Uppercase')}\n`);
});

test('stops at the item limit, empty completed list items and missing pair keys', async () => {
  for (const input of ['1=trim,upper,', '1=,u', '1=trim,,u', '=u']) {
    expect((await resolveDynamicCompletion(cli, ['-t', input])).candidates).toEqual([]);
  }
});

test('completes both sides of positional pairs, matching the first literal separator only', async () => {
  const pair = parsers.pair(steps, parsers.custom('VALUE', String, { completions: ['a=>b', 'a::b', 'abc'] }), {
    separator: '=>',
  });
  const app = command('labels', { args: [positional('labels', parsers.list(pair, { separator: '::' }))] });
  const complete = async (input: string) => (await resolveDynamicCompletion(app, [input])).candidates.map(({ value }) => value);
  expect(await complete('U')).toEqual(['upper']);
  expect(await complete('trim=>x::U')).toEqual(['trim=>x::upper']);
  expect(await complete('trim=>x::upper=>')).toEqual(['trim=>x::upper=>a=>b', 'trim=>x::upper=>abc']);
  expect(await complete('trim=>a=>')).toEqual(['trim=>a=>b']);
});

test('preserves explicit completions and passes the whole token to custom providers', async () => {
  const app = command('tool', {
    args: [
      option('custom', transform, { complete: ({ current }) => [current + 'pper'] }),
      option('mapped', parsers.map(transform, String, { completions: ['1=trim'] })),
      option('path', parsers.pair(steps, parsers.path({ kind: 'file' }))),
    ],
  });
  expect((await resolveDynamicCompletion(app, ['--custom=1=u'])).candidates).toEqual([{ value: '--custom=1=upper' }]);
  expect((await resolveDynamicCompletion(app, ['--mapped', '1='])).candidates).toEqual([{ value: '1=trim' }]);
  expect((await resolveDynamicCompletion(app, ['--path', 'trim=src'])).valueHint).toBe('file');
});
