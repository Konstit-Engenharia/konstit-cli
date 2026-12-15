import {
  expect,
  test,
} from 'bun:test';

import {
  command,
  option,
  parsers,
  positional,
  type ValueParser,
} from '../../src';

type Equal<Left, Right> = (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2 ? true : false;
type Expect<Value extends true> = Value;

const mappedInteger = parsers.map(parsers.integer, (value) => {
  const exactInput: number = value;
  return String(exactInput);
});
export type _MappedIntegerIsExact = Expect<Equal<typeof mappedInteger, ValueParser<string>>>;

const refinedJson = parsers.refine(
  parsers.json(),
  (value): value is { readonly name: string; } =>
    typeof value === 'object' && value !== null && 'name' in value && typeof value.name === 'string',
);
export type _RefinedJsonIsNarrowed = Expect<Equal<typeof refinedJson, ValueParser<{ readonly name: string; }>>>;

const refinedInteger = parsers.refine(parsers.integer, (value) => value > 0);
export type _RefinedIntegerKeepsInput = Expect<Equal<typeof refinedInteger, ValueParser<number>>>;

test('keeps lists inside one token and preserves occurrence boundaries', () => {
  const ids = parsers.list(parsers.integer);
  true satisfies Expect<Equal<typeof ids, ValueParser<readonly [number, ...number[]]>>>;
  const cli = command('select', {
    args: [
      positional('path', parsers.string, { required: true }),
      option('columns', ids),
      option('ids', ids, { repeatable: true, unique: true }),
    ],
    examples: [{ args: { path: 'file.csv', columns: '2,0', ids: ['2,0', '1'] } }],
  });
  expect(cli.renderHelp()).toContain('--columns 2,0');
  expect(cli.parse(['file.csv'])).toMatchObject({ value: { columns: undefined, ids: [] } });
  for (const argv of [
    ['--columns', '2,0', 'file.csv'],
    ['file.csv', '--columns=2,0'],
  ]) {
    expect(cli.parse([...argv, '--ids', '2,0', '--ids', '1', '--ids', '1'])).toMatchObject({
      value: { path: 'file.csv', columns: [2, 0], ids: [[2, 0], [1], [1]] },
    });
  }
  expect(cli.tryParse(['file.csv', '--columns', '1', '2']).ok).toBe(false);
  expect(cli.tryParse(['file.csv', '--columns', '1', '--columns', '2']).ok).toBe(false);
  expect(cli.tryParse(['--columns', '1,,2', 'file.csv'])).toMatchObject({
    error: { tokenIndex: 1, valuePath: [2] },
  });
});

test('checks list bounds independently and stops before parsing an excess item', () => {
  const seen: string[] = [];
  const item = parsers.map(parsers.string, (input) => {
    seen.push(input);
    return input;
  });
  const limited = parsers.list(item, { maxItems: 2 });
  expect(() => limited.parse(`a,b,${'c,'.repeat(100_000)}`)).toThrow('expected at most 2 items');
  expect(seen).toEqual(['a', 'b']);
  for (const maxItems of [2024, 2025]) {
    const input = Array.from({ length: maxItems }, (_, index) => index).join(',');
    const parser = parsers.list(parsers.integer, { maxItems });
    expect(parser.parse(input)).toHaveLength(maxItems);
    expect(() => parser.parse(`${input},0`)).toThrow(`expected at most ${maxItems} items`);
  }
  for (const maxItems of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => parsers.list(item, { maxItems })).toThrow('positive safe integer');
  }
  for (const options of [{ separator: '' }, null, [], { separator: 0 }]) {
    expect(() => parsers.list(item, options as never)).toThrow(TypeError);
    expect(() => parsers.pair(item, item, options as never)).toThrow(TypeError);
  }
  for (const input of ['', ',', 'a,,b', ',a', 'a,']) {
    expect(() => parsers.list(parsers.string).parse(input)).toThrow('non-empty list item');
  }
  expect(() => parsers.list(parsers.custom('bad', () => undefined)).parse('a')).toThrow('returned undefined');
});

test('composes lists of pairs and pairs of lists with literal separators', () => {
  const labels = parsers.list(parsers.pair(parsers.string, parsers.string));
  expect(labels.parse('1=a=b,2=, a= b ')).toEqual([
    { key: '1', value: 'a=b' },
    { key: '2', value: '' },
    { key: ' a', value: ' b ' },
  ]);
  for (const raw of ['a=1,=SP', 'a=1,b']) {
    expect(() => labels.parse(raw)).toThrow('non-empty key');
  }
  const steps = parsers.enum(['trim', 'upper']);
  const pair = parsers.pair(parsers.list(parsers.integer, { separator: '::' }), parsers.list(steps), {
    separator: '=>',
  });
  true satisfies Expect<
    Equal<
      typeof pair,
      ValueParser<{
        readonly key: readonly [number, ...number[]];
        readonly value: readonly ['trim' | 'upper', ...('trim' | 'upper')[]];
      }>
    >
  >;
  expect(pair.completions).toBeUndefined();
  expect(pair.choices).toBeUndefined();
  const transform = parsers.map(
    parsers.refine(pair, ({ key }) => key[0] >= 0),
    ({ key, value }) => ({ columns: key, steps: value }),
  );
  const cli = command('tool', {
    args: [option('transform', transform, { repeatable: true }), option('labels', labels)],
  });
  expect(cli.parse(['--transform', '1::2=>trim,upper', '--transform', '3=>trim'])).toMatchObject({
    value: {
      transform: [
        { columns: [1, 2], steps: ['trim', 'upper'] },
        { columns: [3], steps: ['trim'] },
      ],
    },
  });
  expect(cli.tryParse(['--transform', '1::x=>trim'])).toMatchObject({
    error: { valuePath: ['key', 2], occurrence: 1 },
  });
  expect(cli.tryParse(['--labels=a=1,=SP'])).toMatchObject({ error: { valuePath: [2, 'key'], tokenIndex: 0 } });
  expect(cli.tryParse(['--labels=a=1,missing'])).toMatchObject({ error: { valuePath: [2] } });
  expect(() => labels.parse('a=1,missing')).toThrow('expected KEY=VALUE with a non-empty key (item 2)');
  expect(() => pair.parse('1::2=>upper,oops')).toThrow('expected one of: trim, upper (value, item 2)');
});

test('rejects unknown compound options instead of silently dropping a limit', () => {
  const misspelled = { separator: ',', maxItem: 2 };
  expect(() => parsers.list(parsers.string, misspelled)).toThrow('Unknown list parser option \'maxItem\'');
  const listOnly = { separator: '=', maxItems: 2 };
  expect(() => parsers.pair(parsers.string, parsers.integer, listOnly)).toThrow(
    'Unknown pair parser option \'maxItems\'',
  );
});

test('maps parsed values and preserves raw completion metadata', () => {
  const source = parsers.custom('MODE', (input) => input, {
    completions: ['dev', 'prod'],
    completionHint: 'file',
  });
  const mapped = parsers.map(source, (value) => value.toUpperCase());

  expect(mapped.label).toBe('MODE');
  expect(mapped.parse('dev')).toBe('DEV');
  expect(mapped.completions).toEqual(['dev', 'prod']);
  expect(Object.isFrozen(mapped)).toBe(true);
  expect(Object.isFrozen(mapped.completions)).toBe(true);
  expect(mapped.completionHint).toBe('file');
});

test('allows map completion metadata to override inherited values', () => {
  const source = parsers.custom('VALUE', (input) => input, {
    completions: ['source'],
    completionHint: 'file',
  });
  const mapped = parsers.map(source, (value) => value.length, {
    completions: ['replacement'],
    completionHint: 'directory',
  });
  const mappedWithoutMetadata = parsers.map(parsers.integer, (value) => value + 1);

  expect(mapped.parse('replacement')).toBe('replacement'.length);
  expect(mapped.completions).toEqual(['replacement']);
  expect(mapped.completionHint).toBe('directory');
  expect(mappedWithoutMetadata.completions).toBeUndefined();
  expect(mappedWithoutMetadata.completionHint).toBeUndefined();
});

test('refines values with a custom error and keeps only valid raw completions', () => {
  const source = parsers.enum(['http:', 'https:', 'ftp:']);
  const https = parsers.refine(source, (value) => value === 'https:', 'expected an HTTPS protocol');

  expect(https.parse('https:')).toBe('https:');
  expect(() => https.parse('http:')).toThrow('expected an HTTPS protocol');
  expect(https.completions).toEqual(['https:']);
  expect(https.completionHint).toBeUndefined();
  expect(Object.isFrozen(https.completions)).toBe(true);
});

test('refine preserves hints and filters overridden completion candidates', () => {
  const source = parsers.custom('VALUE', (input) => input, {
    completions: ['source'],
    completionHint: 'file',
  });
  const refined = parsers.refine(source, (value) => value === 'accepted', undefined, {
    completions: ['accepted', 'rejected'],
    completionHint: 'directory',
  });

  expect(refined.completions).toEqual(['accepted']);
  expect(refined.completionHint).toBe('directory');
  expect(() => refined.parse('rejected')).toThrow('expected a value satisfying the refinement');

  const inheritedHint = parsers.refine(source, (value) => value === 'source');
  expect(inheritedHint.completions).toEqual(['source']);
  expect(inheritedHint.completionHint).toBe('file');
});

test('refine drops completion candidates when parsing or the predicate throws', () => {
  const source = parsers.custom(
    'VALUE',
    (input) => {
      if (input === 'parse-error') {
        throw new Error('source parser failed');
      }
      return input;
    },
    { completions: ['accepted', 'rejected', 'predicate-error', 'parse-error'] },
  );
  const refined = parsers.refine(source, (value) => {
    if (value === 'predicate-error') {
      throw new Error('predicate failed');
    }
    return value === 'accepted';
  });

  expect(refined.completions).toEqual(['accepted']);
  expect(() => refined.parse('predicate-error')).toThrow('predicate failed');
  expect(() => refined.parse('rejected')).toThrow('expected a value satisfying the refinement');
});

test('refine type guards return the narrowed runtime value', () => {
  expect(refinedJson.parse('{"name":"Ada"}')).toEqual({ name: 'Ada' });
  expect(() => refinedJson.parse('{"name":1}')).toThrow('expected a value satisfying the refinement');
});
