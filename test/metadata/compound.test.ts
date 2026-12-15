import {
  expect,
  test,
} from 'bun:test';

import { resolveDynamicCompletion } from '../../src/completion.js';
import {
  command,
  describeCommand,
  option,
  parsers,
  positional,
} from '../../src/index.js';

test('describes nested list, pair, tuple and union inputs in declaration order', () => {
  const target = parsers.union(
    parsers.path({ kind: 'file' }),
    parsers.custom('file', String, { completions: ['stdout'] }),
  );
  const tuple = parsers.tuple([parsers.integer, target], { separator: ':' });
  const pair = parsers.pair(parsers.string, tuple, { separator: '=>' });
  const list = parsers.list(pair, { separator: ';;', maxItems: 3 });
  const app = command('tool', { args: [positional('targets', list)] });
  const parser = describeCommand(app).arguments[0]?.parser;
  expect(parser).toEqual({
    kind: 'list',
    label: 'list',
    separator: ';;',
    maxItems: 3,
    item: {
      kind: 'pair',
      label: 'key=>value',
      separator: '=>',
      key: { label: 'string' },
      value: {
        kind: 'tuple',
        label: 'integer:file',
        separator: ':',
        items: [
          { label: 'integer' },
          {
            kind: 'union',
            label: 'file',
            completions: ['stdout'],
            alternatives: [
              { label: 'file', completionHint: 'file' },
              { label: 'file', completions: ['stdout'] },
            ],
          },
        ],
      },
    },
  });
  const tupleMetadata = parser?.item?.value;
  const alternatives = tupleMetadata?.items?.[1]?.alternatives;
  for (const node of [
    parser?.item,
    parser?.item?.key,
    tupleMetadata,
    tupleMetadata?.items,
    alternatives,
    alternatives?.[1],
  ]) {
    expect(Object.isFrozen(node)).toBe(true);
  }
  expect(JSON.parse(JSON.stringify(parser))).toEqual(parser);
});

test('describes record keys and values recursively and filters hidden choices at every depth', () => {
  const mode = parsers.enum(
    [
      { value: 'dev', aliases: ['local'], describe: 'Development' },
      { value: 'internal', hide: true },
    ],
    { ignoreCase: true },
  );
  const server = parsers.object({ mode: { parser: mode, aliases: ['m'], default: 'dev' } });
  const record = parsers.record(mode, parsers.union(server, parsers.integer), {
    separator: ';',
    keyValueSeparator: '=>',
    maxItems: 2,
  });
  const app = command('deploy', {
    args: [option('servers', record, { global: true }), option('secret', record, { sensitive: true })],
    subcommands: [command('run')],
  });
  for (const includeHidden of [false, true]) {
    const metadata = describeCommand(app, { includeHidden });
    const parser = metadata.arguments[0]?.parser;
    expect(parser).toMatchObject({
      kind: 'record',
      separator: ';',
      keyValueSeparator: '=>',
      maxItems: 2,
      key: { ignoreCase: true, completions: ['dev'] },
      value: { kind: 'union' },
    });
    expect(parser).not.toHaveProperty('item');
    const field = parser?.value?.alternatives?.[0]?.fields?.[0];
    expect(field).toMatchObject({ name: 'mode', aliases: ['m'], defaultValue: 'dev' });
    expect(field?.parser).toEqual(parser?.key);
    expect(parser?.key?.choices?.[0]).toEqual({ value: 'dev', aliases: ['local'], describe: 'Development' });
    expect(parser?.key?.choices?.map(({ value }) => value)).toEqual(includeHidden ? ['dev', 'internal'] : ['dev']);
    expect(JSON.stringify(metadata).includes('internal')).toBe(includeHidden);
    expect(metadata.subcommands[0]?.inheritedArguments[0]?.parser).toEqual(parser);
    expect(metadata.arguments[1]).not.toHaveProperty('parser');
  }
});

test('reports default separators without inventing collection limits or running callbacks', () => {
  let calls = 0;
  const custom = parsers.custom('list', (input) => {
    calls++;
    return input;
  });
  const record = parsers.record(custom, parsers.pair(custom, parsers.list(custom)), { separator: ';' });
  const app = command('tool', { args: [option('data', parsers.object({ record }, { separator: '|' }))] });
  const parser = describeCommand(app).arguments[0]?.parser?.fields?.[0]?.parser;
  expect(parser).toEqual({
    kind: 'record',
    label: 'record',
    separator: ';',
    keyValueSeparator: '=',
    key: { label: 'list' },
    value: {
      kind: 'pair',
      label: 'key=value',
      separator: '=',
      key: { label: 'list' },
      value: { kind: 'list', label: 'list', separator: ',', item: { label: 'list' } },
    },
  });
  expect(parser).not.toHaveProperty('maxItems');
  expect(parser?.value?.value).not.toHaveProperty('maxItems');
  expect(calls).toBe(0);
});

test('keeps union structure through wrappers without overriding explicit whole-token completions', async () => {
  const source = parsers.union(parsers.literal('auto'), parsers.list(parsers.boolean));
  const refined = parsers.refine(source, () => true, undefined, { completions: ['true,false'] });
  const mapped = parsers.map(refined, String);
  const app = command('tool', { args: [option('raw', source), option('mapped', mapped)] });
  const [raw, wrapped,] = describeCommand(app).arguments;
  expect(raw?.parser?.alternatives?.[1]?.item?.label).toBe('boolean');
  expect(wrapped?.parser).toMatchObject({ kind: 'union', completions: ['true,false'] });
  expect(wrapped?.parser?.alternatives).toEqual(raw?.parser?.alternatives);
  expect((await resolveDynamicCompletion(app, ['--raw', 'true,f'])).candidates).toEqual([{ value: 'true,false' }]);
  expect((await resolveDynamicCompletion(app, ['--mapped', 't'])).candidates).toEqual([{ value: 'true,false' }]);
});
