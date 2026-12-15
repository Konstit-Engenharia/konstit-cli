import {
  expect,
  test,
} from 'bun:test';

import { resolveDynamicCompletion } from '../../src/completion.js';
import {
  command,
  describeCommand,
  flag,
  option,
  parsers,
  renderManPage,
  renderMarkdown,
} from '../../src/index.js';

test('feature metadata preserves defaults and visible enum documentation', () => {
  const app = command('serve', {
    args: [
      option(
        'mode',
        parsers.enum(
          [
            { value: 'development', aliases: ['dev'], describe: 'Local development' },
            { value: 'production', aliases: [], describe: 'Production deployment', hide: false },
            { value: 'legacy', aliases: ['old'], describe: 'Hidden mode', hide: true },
            'test',
          ],
          { ignoreCase: true },
        ),
        { default: 'development', global: true },
      ),
      option('port', parsers.integer, { default: 3000 }),
      option('tags', parsers.string, { repeatable: true, defaultValues: ['local', 'debug'] }),
      flag('secret', { hide: true }),
    ],
    subcommands: [command('status')],
    defaultIf: [
      { source: 'mode', equals: 'production', target: 'port', value: 443 },
      { source: 'mode', target: 'tags', value: ['explicit'] },
      { source: 'secret', target: 'port', value: 80 },
    ],
    argsOverrideSelf: true,
  });
  const metadata = describeCommand(app);
  expect(metadata.argsOverrideSelf).toBe(true);
  expect(metadata.defaultIf).toEqual([
    { source: 'mode', target: 'port', hasEquals: true, equals: 'production', value: 443 },
    { source: 'mode', target: 'tags', hasEquals: false, value: ['explicit'] },
  ]);
  expect(metadata.arguments[2]).toMatchObject({ hasDefaultValue: true, defaultValues: ['local', 'debug'] });
  const parser = metadata.arguments[0]?.parser;
  expect(parser?.ignoreCase).toBe(true);
  expect(parser?.choices?.map(({ value }) => value)).toEqual(['development', 'production', 'test']);
  expect(Object.isFrozen(parser?.choices?.[0]?.aliases)).toBe(true);
  expect(Object.isFrozen(metadata.defaultIf[1]?.value)).toBe(true);
  expect(metadata.subcommands[0]?.inheritedArguments[0]?.parser).toEqual(parser);
  expect(describeCommand(app, { includeHidden: true }).defaultIf).toHaveLength(3);
  expect(describeCommand(app, { includeHidden: true }).arguments[0]?.parser?.choices).toHaveLength(4);
  for (const rendered of [app.renderHelp(), renderMarkdown(app), renderManPage(app)]) {
    expect(rendered).toContain('Local development');
    expect(rendered).toContain('insensitive values');
    expect(rendered).toContain('aliases: dev');
    expect(rendered).not.toContain('legacy');
    expect(rendered).not.toContain('Hidden mode');
  }
  expect(app.renderHelp()).toContain('[default: local,debug]');
  expect(renderMarkdown(app)).toContain('default: \\["local","debug"\\]');
  expect(renderMarkdown(app)).toContain('is explicitly provided');
  expect(renderMarkdown(app)).toContain('defaults to `443`');
  expect(renderMarkdown(app)).toContain('Later occurrences replace');
});

test('describes object fields once in declaration order, with their own presence and parsing rules', () => {
  const server = parsers.object(
    {
      host: { parser: parsers.string, aliases: ['h', 'address'], describe: 'Server address' },
      port: { parser: parsers.integer, default: 0 },
      secure: { parser: parsers.boolean, required: false, default: false },
      file: { parser: parsers.path({ kind: 'file' }), required: false },
    },
    { ignoreCase: true, separator: ';', keyValueSeparator: ':' },
  );
  const app = command('app', {
    args: [option('server', server, { global: true }), option('port', parsers.integer)],
    subcommands: [command('start')],
  });
  const metadata = describeCommand(app);
  const parser = metadata.arguments[0]?.parser;
  expect(parser).toEqual({
    label: 'object',
    kind: 'object',
    separator: ';',
    keyValueSeparator: ':',
    ignoreCase: true,
    fields: [
      {
        name: 'host',
        aliases: ['h', 'address'],
        describe: 'Server address',
        required: true,
        hasDefaultValue: false,
        parser: { label: 'string' },
      },
      {
        name: 'port',
        aliases: [],
        required: false,
        hasDefaultValue: true,
        defaultValue: 0,
        parser: { label: 'integer' },
      },
      {
        name: 'secure',
        aliases: [],
        required: false,
        hasDefaultValue: true,
        defaultValue: false,
        parser: { label: 'boolean', completions: ['true', 'false'] },
      },
      {
        name: 'file',
        aliases: [],
        required: false,
        hasDefaultValue: false,
        parser: { label: 'file', completionHint: 'file' },
      },
    ],
  });
  expect(metadata.arguments[0]?.hasDefaultValue).toBe(false);
  expect(metadata.arguments[1]?.parser).toEqual({ label: 'integer' });
  expect(metadata.subcommands[0]?.inheritedArguments[0]?.parser).toEqual(parser);
  expect(Object.isFrozen(parser?.fields)).toBe(true);
  expect(Object.isFrozen(parser?.fields?.[0])).toBe(true);
  expect(Object.isFrozen(parser?.fields?.[0]?.aliases)).toBe(true);
  expect(Object.isFrozen(parser?.fields?.[0]?.parser)).toBe(true);
  expect(renderMarkdown(app)).toContain('case-insensitive field names');
  expect(renderMarkdown(app)).not.toContain('case-insensitive values');
});

test('recursively filters hidden choices and omits sensitive object schemas even with includeHidden', () => {
  const mode = parsers.enum([
    { value: 'production', aliases: ['prod'], describe: 'Production mode' },
    { value: 'internal', hide: true },
  ]);
  const inner = parsers.object({ mode });
  const outer = parsers.object({ server: { parser: inner, aliases: ['s'], required: true } }, { separator: ';' });
  const secret = parsers.object({
    token: {
      parser: parsers.string,
      aliases: ['privateAlias'],
      describe: 'privateDescription',
      default: 'privateValue',
    },
  });
  const app = command('tool', { args: [option('target', outer), option('secret', secret, { sensitive: true })] });
  for (const includeHidden of [false, true]) {
    const metadata = describeCommand(app, { includeHidden });
    const server = metadata.arguments[0]?.parser?.fields?.[0];
    expect(server).toMatchObject({ name: 'server', aliases: ['s'], required: true });
    expect(server?.parser).toMatchObject({ separator: ',', keyValueSeparator: '=', ignoreCase: false });
    const field = server?.parser.fields?.[0];
    expect(field).toMatchObject({ name: 'mode', required: true, hasDefaultValue: false });
    expect(field?.parser.choices?.[0]).toEqual({ value: 'production', aliases: ['prod'], describe: 'Production mode' });
    expect(field?.parser.choices).toHaveLength(includeHidden ? 2 : 1);
    expect(metadata.arguments[1]).not.toHaveProperty('parser');
    expect(JSON.stringify(metadata)).not.toContain('private');
  }
});

test('copies field defaults safely and distinguishes omitted values from unsupported defaults', () => {
  const callback = () => 'opaque';
  const defaults = { ['__proto__']: ['safe'], nested: { count: 1 } };
  const cyclic: Record<string, unknown> = {};
  cyclic['self'] = cyclic;
  const parser = parsers.object({
    payload: { parser: parsers.json(), default: defaults },
    big: { parser: parsers.bigint, default: 12n },
    empty: { parser: parsers.literal(null), default: null },
    invalid: { parser: parsers.json(), default: { callback } },
    cyclic: { parser: parsers.json(), default: cyclic },
    omitted: { parser: parsers.string, required: false },
  });
  const fields = describeCommand(command('tool', { args: [option('data', parser)] })).arguments[0]?.parser?.fields;
  defaults.nested.count = 2;
  defaults.__proto__.push('later');
  const copy = fields?.[0]?.defaultValue;
  expect(copy).toEqual({ ['__proto__']: ['safe'], nested: { count: 1 } });
  expect(JSON.stringify(copy)).toContain('"__proto__":["safe"]');
  expect(Object.isFrozen(copy)).toBe(true);
  expect(Object.isFrozen(Object.getOwnPropertyDescriptor(copy, 'nested')?.value)).toBe(true);
  expect(fields?.[1]?.defaultValue).toBe('12n');
  expect(fields?.[2]).toMatchObject({ hasDefaultValue: true, defaultValue: null });
  for (const index of [3, 4, 5]) {
    expect(fields?.[index]?.hasDefaultValue).toBe(index !== 5);
    expect(fields?.[index]).not.toHaveProperty('defaultValue');
  }
});

test('preserves object input metadata through wrappers and respects whole-token completion overrides', async () => {
  let calls = 0;
  const source = parsers.object({
    port: parsers.custom('PORT', (raw) => {
      calls++;
      return Number(raw);
    }),
  });
  const refined = parsers.refine(source, ({ port }) => port > 0);
  const mapped = parsers.map(refined, ({ port }) => port, { completions: ['port=80'] });
  const app = command('tool', { args: [option('server', mapped)] });
  const parser = describeCommand(app).arguments[0]?.parser;
  expect(parser?.fields?.[0]?.parser).toEqual({ label: 'PORT' });
  expect(parser?.completions).toEqual(['port=80']);
  expect(JSON.parse(JSON.stringify(parser))).toEqual(parser);
  expect((await resolveDynamicCompletion(app, ['--server=p'])).candidates).toEqual([{ value: '--server=port=80' }]);
  expect(calls).toBe(0);
});

test('metadata omits unsupported defaults without exposing callbacks', () => {
  const callback = () => 1;
  const parser = parsers.custom('CALLBACK', () => callback);
  const app = command('callbacks', {
    args: [
      option('source', parser),
      option('target', parser),
      option('list', parser, { repeatable: true, defaultValues: [callback] }),
    ],
    defaultIf: [{ source: 'source', equals: callback, target: 'target', value: callback }],
  });
  const metadata = describeCommand(app);
  expect(metadata.defaultIf).toEqual([{ source: 'source', target: 'target', hasEquals: true }]);
  expect(metadata.arguments[2]?.defaultValues).toBeUndefined();
  expect(metadata.arguments[2]?.hasDefaultValue).toBe(true);
  expect(renderMarkdown(app)).toContain('default: unavailable');
});

test('metadata hides exclusive sets with hidden arguments and opaque missing defaults', () => {
  const callback = () => 1;
  const app = command('tool', {
    args: [
      flag('visible'),
      flag('hidden', { hide: true }),
      option(
        'callback',
        parsers.custom('CALLBACK', () => callback),
        { defaultMissing: callback },
      ),
    ],
    exclusive: ['visible', 'hidden'],
  });
  expect(describeCommand(app).exclusiveArguments).toEqual([]);
  expect(describeCommand(app, { includeHidden: true }).exclusiveArguments).toEqual(['visible', 'hidden']);
  expect(renderMarkdown(app)).toContain('missing-value default: unavailable');
});
