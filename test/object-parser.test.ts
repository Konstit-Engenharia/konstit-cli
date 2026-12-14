import {
  expect,
  test,
} from 'bun:test';
import { resolveDynamicCompletion } from '../src/completion.js';
import {
  command,
  ErrorKind,
  option,
  parsers,
  validateConfig,
  type Infer,
  type ValueParser,
} from '../src/index.js';
import { invoke } from '../src/testing.js';

type Equal<Left, Right> = (<T>() => T extends Left ? 1 : 2) extends (<T>() => T extends Right ? 1 : 2) ? true : false;
type Expect<Value extends true> = Value;

const server = parsers.object({
  host: parsers.string,
  port: { parser: parsers.range(1, 65535, { integer: true }), default: 8080 },
  secure: { parser: parsers.boolean, default: false },
  name: { parser: parsers.string, required: false },
});
const deploy = command('deploy', {
  args: [option('server', server, { repeatable: true, uniqueBy: (item) => item.host, env: 'SERVERS' })],
});

type Server = { readonly host: string; readonly port: number; readonly secure: boolean; readonly name?: string; };
type _Server = Expect<Equal<typeof server, ValueParser<Server>>>;
type _Servers = Expect<Equal<Infer<typeof deploy>['server'], readonly Server[]>>;

function _objectTypes() {
  // @ts-expect-error a shape must declare at least one field
  parsers.object({});
  // @ts-expect-error a field needs a parser
  parsers.object({ host: { required: false } });
  // @ts-expect-error a default is checked against its parser's output
  parsers.object({ port: { parser: parsers.integer, default: '80' } });
  // @ts-expect-error defaults cannot widen a literal union
  parsers.object({ format: { parser: parsers.enum(['csv', 'tsv']), default: 'json' } });
  // @ts-expect-error undefined denotes an omitted field
  parsers.object({ host: { parser: parsers.string, default: undefined } });
  // @ts-expect-error a required field cannot supply a default
  parsers.object({ secure: { parser: parsers.boolean, default: true, required: true } });
  // @ts-expect-error unknown descriptor keys are rejected
  parsers.object({ host: { parser: parsers.string, require: false } });
  // @ts-expect-error field names must be strings
  parsers.object({ [Symbol()]: parsers.string });
  // @ts-expect-error a parsed object is readonly
  server.parse('host=x').port = 2;
}

test('infers named fields in any order and fills only omitted defaults', () => {
  expect(Object.isFrozen(server)).toBe(true);
  const result = server.parse('host=api');
  expect(result).toEqual({ host: 'api', port: 8080, secure: false });
  expect(Object.hasOwn(result, 'name')).toBe(false);
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.getPrototypeOf(result)).toBeNull();
  expect(server.parse('secure=yes,name=,port=443,host= a=b ')).toEqual({ host: ' a=b ', port: 443, secure: true, name: '' });
});

test('preserves parsed defaults, literal unions and optional field absence', () => {
  const calls: string[] = [];
  const size = parsers.map(parsers.string, (input) => {
    calls.push(input);
    return input.length;
  });
  const shape = {
    size: { parser: size, default: 0 },
    mode: { parser: parsers.enum(['csv', 'tsv']), required: false as const },
    disabled: { parser: parsers.literal(null), default: null },
  };
  const parser = parsers.object(shape);
  type _Result = Expect<
    Equal<typeof parser, ValueParser<{ readonly size: number; readonly mode?: 'csv' | 'tsv'; readonly disabled: null; }>>
  >;
  shape.size.default = 9;
  expect(parser.parse('')).toEqual({ size: 0, disabled: null });
  expect(calls).toEqual([]);
  expect(parser.parse('size=abc,mode=tsv')).toEqual({ size: 3, disabled: null, mode: 'tsv' });
  expect(calls).toEqual(['abc']);
  const optional = parsers.object({ name: { parser: parsers.string, required: false } });
  expect(optional.parse('')).toEqual({});
  expect(() => server.parse('host=api,port=')).toThrow('port');
});

test('snapshots field settings and accepts ordinary names that shadow object properties', () => {
  const options = { separator: '::', keyValueSeparator: '=>', ignoreCase: true };
  const parser = parsers.object({
    ['__proto__']: { parser: parsers.string },
    constructor: { parser: parsers.integer, required: true },
    toString: { parser: parsers.boolean, required: false, default: false },
  }, options);
  options.ignoreCase = false;
  options.separator = ',';
  const result = parser.parse('Constructor=>3::__PROTO__=>a=>b');
  expect(Object.getPrototypeOf(result)).toBeNull();
  expect(Object.entries(result)).toEqual([['__proto__', 'a=>b'], ['constructor', 3], ['toString', false]]);
  expect(() => parser.parse('constructor=>3')).toThrow('missing required object field (__proto__)');
  expect(() => parser.parse('__proto__=>a::constructor=>3::CONSTRUCTOR=>2')).toThrow('duplicate object field (constructor)');
  expect(() => server.parse('HOST=x')).toThrow('unknown object field');
});

test('rejects invalid shapes, descriptors and ambiguous settings at construction', () => {
  for (const shape of [null, 'x', [], {}, { [Symbol()]: parsers.integer, x: parsers.string }]) {
    expect(() => parsers.object(shape as never)).toThrow('non-empty shape');
  }
  for (const name of ['', 'bad,name', 'bad=name', 'bad\nname']) {
    expect(() => parsers.object({ [name]: parsers.string })).toThrow('Invalid object field name');
  }
  for (const field of [
    null,
    true,
    {},
    { parser: null },
    { parser: parsers.integer, required: 1 },
    { parser: parsers.string, optional: true },
    { parser: parsers.string, default: undefined },
    { parser: parsers.string, default: 'x', required: true },
  ]) {
    expect(() => parsers.object({ name: field } as never)).toThrow(TypeError);
  }
  for (const options of [
    null,
    [],
    { unknown: true },
    { ignoreCase: 1 },
    { separator: '' },
    { keyValueSeparator: '' },
    { keyValueSeparator: 2 },
    { separator: '=', keyValueSeparator: '=>' },
  ]) {
    expect(() => parsers.object({ id: parsers.integer }, options as never)).toThrow(TypeError);
  }
  expect(() => parsers.object({ x: parsers.string, X: parsers.integer }, { ignoreCase: true })).toThrow('Ambiguous object field');
});

test('reports field names, structural positions and repeatable occurrences', () => {
  for (
    const [input, valuePath,] of [
      ['', ['host']],
      ['port=2', ['host']],
      ['host=a,port=65536', ['port']],
      ['host=a,host=b', ['host']],
      ['host=a,unknown=2', [2]],
      ['host=a,=x', [2]],
      ['host=a,port', [2]],
      ['host=a,', [2]],
    ] as const
  ) {
    expect(deploy.tryParse(['--server=host=ok', '--server', input])).toMatchObject({
      error: { kind: ErrorKind.InvalidValue, valuePath, occurrence: 2, tokenIndex: 2 },
    });
  }
  const invalid = parsers.object({ x: parsers.custom('bad', () => undefined) });
  expect(() => invalid.parse('x=1')).toThrow('a value parser returned undefined (x)');
});

test('combines objects with lists, pairs and nested objects in JSON diagnostics', async () => {
  const target = parsers.object({
    server: parsers.object(
      { ports: parsers.list(parsers.integer, { separator: '+' }), mode: parsers.union(parsers.literal('auto'), parsers.integer) },
      { separator: ';', keyValueSeparator: ':', ignoreCase: true },
    ),
  });
  const routes = parsers.list(parsers.pair(parsers.string, target, { separator: '=>' }), { separator: '|' });
  const app = command('tool', { args: [option('routes', routes)] });
  const valid = 'x=>server=ports:80+443;mode:auto';
  expect(routes.parse(valid)).toEqual([{ key: 'x', value: { server: { ports: [80, 443], mode: 'auto' } } }]);
  const result = await invoke(app, ['--routes=' + valid + '|y=>server=PORTS:1+x;mode:4'], { diagnostics: 'json' });
  expect(JSON.parse(result.stderr)).toMatchObject({ valuePath: [2, 'value', 'server', 'ports', 2] });
});

test('parses one token per occurrence across input sources and preserves redaction', async () => {
  expect(deploy.parse(['--server=host=api', '--server', 'host=web,port=443'])).toMatchObject({
    value: { server: [{ host: 'api', port: 8080 }, { host: 'web', port: 443 }] },
  });
  expect(deploy.tryParse(['--server=host=api', '--server=host=api,port=443'])).toMatchObject({
    error: { kind: ErrorKind.InvalidValue },
  });
  expect(deploy.parse([], { env: { SERVERS: 'host=api' } })).toMatchObject({ value: { server: [{ host: 'api' }] } });
  const config = { values: { server: ['host=web,secure=true'] } };
  expect(validateConfig(deploy, config).valid).toBe(true);
  expect(deploy.parse([], { config, env: {} })).toMatchObject({ value: { server: [{ host: 'web', secure: true }] } });
  expect(validateConfig(deploy, { values: { server: 'port=80' } }).valid).toBe(false);
  const secret = command('tool', { args: [option('secret', server, { sensitive: true })] });
  for (const failure of [
    secret.tryParse(['--secret=host=x,port=private']),
    deploy.tryParse([], { env: { SERVERS: 'host=api,port=private' } }),
  ]) {
    expect(failure.type).toBe('error');
    if (failure.type === 'error') {
      expect(failure.error.valuePath).toBeUndefined();
      expect(failure.error.output).not.toContain('private');
    }
  }
  expect((await resolveDynamicCompletion(secret, ['--secret='])).candidates).toEqual([]);
});

test('suggests unused field assignments and delegates to active parsers without parsing input', async () => {
  const complete = async (raw: string) =>
    (await resolveDynamicCompletion(deploy, ['--server=' + raw])).candidates.map(({ value }) => value);
  expect(await complete('')).toEqual(['--server=host=', '--server=port=', '--server=secure=', '--server=name=']);
  expect(await complete('host=api,')).toEqual(['--server=host=api,port=', '--server=host=api,secure=', '--server=host=api,name=']);
  expect(await complete('host=api,s')).toEqual(['--server=host=api,secure=']);
  expect(await complete('host=a=b,secure=t')).toEqual(['--server=host=a=b,secure=true']);
  for (const invalid of ['missing,', 'unknown=a,', 'host=a,host=b,', 'secure=true,secure=', 'bad=', 'HOST']) {
    expect(await complete(invalid)).toEqual([]);
  }
  const parser = parsers.object(
    {
      id: parsers.custom('id', () => {
        throw new Error('unexpected parse');
      }),
      data: parsers.object(
        {
          mode: parsers.enum([{ value: 'prod', describe: 'Production' }, { value: 'private', hide: true }, 'a,b']),
          file: parsers.path({ kind: 'file' }),
        },
        { separator: '::', keyValueSeparator: '=>', ignoreCase: true },
      ),
    },
    { ignoreCase: true },
  );
  const app = command('tool', { args: [option('input', parsers.map(parser, (value) => value.data))] });
  expect(await resolveDynamicCompletion(app, ['--input', 'ID=x,D'])).toMatchObject({ current: 'D', candidates: [{ value: 'ID=x,data=' }] });
  expect(await resolveDynamicCompletion(app, ['--input=ID=x,DATA=M'])).toMatchObject({
    current: 'M',
    candidates: [{ value: '--input=ID=x,DATA=mode=>' }],
  });
  expect(await resolveDynamicCompletion(app, ['--input=ID=x,DATA=MODE=>p'])).toMatchObject({
    current: 'p',
    candidates: [{ value: '--input=ID=x,DATA=MODE=>prod', description: 'Production' }],
  });
  expect((await resolveDynamicCompletion(app, ['--input=data=mode=>X'], { filter: false })).candidates).toEqual([
    { value: '--input=data=mode=>prod', description: 'Production' },
  ]);
  expect((await resolveDynamicCompletion(app, ['--input=data=mode=>prod::file=>src'])).valueHint).toBe('file');
});
