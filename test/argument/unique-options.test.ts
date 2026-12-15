import {
  expect,
  test,
} from 'bun:test';

import {
  command,
  describeCommand,
  ErrorKind,
  flag,
  option,
  parsers,
  positional,
  validateConfig,
  type Infer,
} from '../../src/index.js';

const modeParser = parsers.enum([{ value: 'fast', aliases: ['f'] }, 'safe'], { ignoreCase: true });
const cli = command('tool', {
  args: [
    option('mode', modeParser, {
      short: 'm',
      repeatable: true,
      unique: true,
      valueDelimiter: ',',
      env: 'TEST_UNIQUE_MODES',
    }),
  ],
});

type Equal<Left, Right> = (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2 ? true : false;
type Expect<Value extends true> = Value;
export type _UniqueModeIsReadonlyArray = Expect<Equal<Infer<typeof cli>['mode'], readonly ('fast' | 'safe')[]>>;

export function _checkUniqueOptionTypes(first: 'fast' | 'safe', second: 'fast' | 'safe') {
  // @ts-expect-error uniqueBy needs a repeatable option
  option('mode', modeParser, { uniqueBy: (mode) => mode });
  // @ts-expect-error select one uniqueness policy
  option('mode', modeParser, { repeatable: true, unique: true, uniqueBy: (mode) => mode });
  // @ts-expect-error selector sees a parsed value, not a raw token
  option('header', parsers.keyValue, { repeatable: true, uniqueBy: (raw: string) => raw });
  // @ts-expect-error asynchronous keys cannot be compared
  option('mode', modeParser, { repeatable: true, uniqueBy: async (mode) => mode });
  // @ts-expect-error unique options must be repeatable
  option('mode', modeParser, { unique: true });
  // @ts-expect-error unique is an option setting
  positional('mode', modeParser, { repeatable: true, unique: true });
  // @ts-expect-error the canonical literal occurs twice
  option('mode', modeParser, { repeatable: true, unique: true, defaultValues: ['fast', 'safe', 'fast'] });
  option('mode', modeParser, { repeatable: true, unique: true, defaultValues: ['safe', 'fast'] });
  option('mode', modeParser, { repeatable: true, unique: true, defaultValues: [first, second] });
}

test('compares selected keys across resolved values without modifying the parsed output', () => {
  const headers = command('fetch', {
    args: [
      option('header', parsers.keyValue, {
        repeatable: true,
        valueDelimiter: ',',
        env: 'HEADERS',
        global: true,
        uniqueBy: ({ key }) => key.toLowerCase(),
        defaultValues: [
          { key: 'a', value: '1' },
          { key: 'A', value: '2' },
        ],
      }),
    ],
    subcommands: [command('child')],
  });
  const config = { values: { header: ['A=1', 'a=2'] } };
  true satisfies Expect<
    Equal<Infer<typeof headers>['header'], readonly { readonly key: string; readonly value: string; }[]>
  >;
  const failure = {
    error: {
      kind: ErrorKind.InvalidValue,
      argumentName: 'header',
      message: 'invalid value for \'--header\': values must have unique keys',
    },
  };
  expect(headers.tryParse([], { env: {} })).toMatchObject(failure);
  expect(headers.tryParse([], { env: { HEADERS: 'A=1,a=2' } })).toMatchObject(failure);
  expect(headers.tryParse([], { config, env: {} })).toMatchObject(failure);
  expect(headers.tryParse(['--header=A=1', 'child', '--header=a=2'])).toMatchObject(failure);
  expect(validateConfig(headers, config).issues).toMatchObject([{ kind: 'invalid-value', argumentName: 'header' }]);
  expect(headers.parse(['--header=A=1,b=2'], { config })).toMatchObject({
    value: {
      header: [
        { key: 'A', value: '1' },
        { key: 'b', value: '2' },
      ],
    },
  });
  const metadata = describeCommand(headers).arguments[0];
  expect(metadata?.unique).toBe(true);
  expect(metadata).not.toHaveProperty('uniqueBy');
});

test('validates uniqueBy declarations and redacts selector failures', () => {
  const uniqueBy = (value: string) => value;
  expect(() => option('x', parsers.string, { uniqueBy } as never)).toThrow('requires a repeatable option');
  expect(() => option('x', parsers.string, { repeatable: true, uniqueBy: true } as never)).toThrow(
    'must be a function',
  );
  expect(() => option('x', parsers.string, { repeatable: true, unique: true, uniqueBy } as never)).toThrow(
    'Cannot combine',
  );
  expect(() => positional('x', parsers.string, { uniqueBy } as never)).toThrow('cannot configure uniqueBy');
  for (const selector of [
    () => ({}),
    () => {
      throw new Error('private');
    },
    () => null,
  ]) {
    const app = command('tool', {
      args: [option('secret', parsers.string, { repeatable: true, sensitive: true, uniqueBy: selector } as never)],
    });
    expect(app.tryParse(['--secret=a', '--secret=b'])).toMatchObject({
      error: { kind: ErrorKind.InvalidValue, message: 'invalid value for \'--secret\'' },
    });
  }
});

test('returns unique canonical values in input order as a frozen array', () => {
  const parsed = cli.parse(['--mode', 'SAFE', '-m', 'F'], { env: {} });
  expect(parsed.type).toBe('value');
  if (parsed.type === 'value') {
    expect(parsed.value.mode).toEqual(['safe', 'fast']);
    expect(Object.isFrozen(parsed.value.mode)).toBe(true);
  }
  expect(cli.tryParse([], { env: {} })).toMatchObject({ type: 'value', value: { mode: [] } });
  expect(describeCommand(cli).arguments[0]?.unique).toBe(true);
});

test('rejects duplicate parsed values across occurrences and within an occurrence', () => {
  for (const argv of [['--mode', 'F', '-m', 'fast'], ['--mode=fast,F']]) {
    expect(cli.tryParse(argv, { env: {} })).toMatchObject({
      type: 'error',
      error: {
        kind: ErrorKind.InvalidValue,
        argumentName: 'mode',
        message: 'invalid value for \'--mode\': values must be unique',
      },
    });
  }
});

test('checks the resolved environment or config array', () => {
  const config = { values: { mode: ['F', 'fast'] } };
  for (const options of [{ env: { TEST_UNIQUE_MODES: 'fast,F' } }, { env: {}, config }]) {
    expect(cli.tryParse([], options)).toMatchObject({
      type: 'error',
      error: { kind: ErrorKind.InvalidValue, argumentName: 'mode' },
    });
  }
  expect(cli.tryParse(['--mode', 'safe'], { env: { TEST_UNIQUE_MODES: 'fast,F' }, config })).toMatchObject({
    type: 'value',
    value: { mode: ['safe'] },
  });
});

test('checks defaults resolved at runtime', () => {
  const defaults: readonly ('fast' | 'safe')[] = ['fast', 'fast'];
  const withDefaults = command('tool', {
    args: [
      flag('safe'),
      option('mode', modeParser, { repeatable: true, unique: true, defaultValues: defaults, defaultMissing: 'safe' }),
    ],
    defaultIf: [{ source: 'safe', target: 'mode', value: ['safe', 'safe'] }],
  });
  for (const argv of [[], ['--safe'], ['--mode', '--mode']]) {
    expect(withDefaults.tryParse(argv)).toMatchObject({
      type: 'error',
      error: { kind: ErrorKind.InvalidValue, argumentName: 'mode' },
    });
  }
  expect(withDefaults.tryParse(['--mode=fast'])).toMatchObject({ type: 'value', value: { mode: ['fast'] } });
});

test('checks inherited values together and redacts sensitive diagnostics', () => {
  const parent = command('tool', {
    args: [option('secret', parsers.string, { global: true, repeatable: true, unique: true, sensitive: true })],
    subcommands: [command('child')],
  });
  expect(parent.tryParse(['--secret', 'private', 'child', '--secret', 'private'])).toMatchObject({
    type: 'error',
    error: { kind: ErrorKind.InvalidValue, argumentName: 'secret', message: 'invalid value for \'--secret\'' },
  });
});

test('validates widened option definitions and leaves uniqueness opt-in', () => {
  expect(() => option('mode', modeParser, { unique: true } as never)).toThrow('unique requires a repeatable option');
  expect(() => option('mode', modeParser, { repeatable: true, unique: 'yes' } as never)).toThrow(
    '\'unique\' must be a boolean',
  );
  expect(() => positional('mode', modeParser, { repeatable: true, unique: true } as never)).toThrow(
    'cannot configure unique',
  );
  const repeated = command('tool', { args: [option('mode', modeParser, { repeatable: true, unique: false })] });
  expect(repeated.tryParse(['--mode', 'F', '--mode', 'fast'])).toMatchObject({
    type: 'value',
    value: { mode: ['fast', 'fast'] },
  });
});
