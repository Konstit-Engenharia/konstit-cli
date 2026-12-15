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
import { resolveDynamicCompletion } from '../../src/completion';
import { invoke } from '../../src/testing';

test('ranks before limiting results, handles swaps and keeps declaration order when no spelling was given', () => {
  const formats = ['text', ...Array.from({ length: 80 }, (_, i) => 'format-' + i), 'json'] as const;
  const cli = command('report', { args: [option('format', parsers.enum(formats), { short: 'f', required: true })] });
  const repairs = cli.repair(['--format=JSNO']);
  expect(repairs).toHaveLength(5);
  expect(repairs[0]).toEqual({
    argv: ['--format=json'],
    cost: 1,
    edits: [{ type: 'set', index: 0, token: '--format=json' }],
  });
  expect(cli.repair(['-f', 'jsno'])[0]?.argv).toEqual(['-f', 'json']);
  expect(cli.repair([]).map((r) => r.argv[0])).toEqual(formats.slice(0, 5).map((v) => '--format=' + v));
  const input = command('open', { args: [positional('name', parsers.enum(['abxy', 'abcd', 'a😀bc', 'a😁bc']))] });
  expect(input.repair(['abdc'])[0]?.argv).toEqual(['abcd']);
  expect(
    input
      .repair(['a😃bc'])
      .slice(0, 2)
      .map((r) => r.argv[0]),
  ).toEqual(['a😀bc', 'a😁bc']);
});

test('ranks canonical names within scope, including ambiguous subcommands, while preserving inline values', async () => {
  const cli = command('tool', {
    args: [
      option('former'),
      option('forms'),
      option('format'),
      option('form', parsers.string, { hide: true }),
      option('fort', parsers.string, { sensitive: true }),
    ],
    subcommands: [command('deployed'), command('deploy'), command('deply'), command('deployyx', { hide: true })],
  });
  expect(cli.repair(['--formt=a=b']).map((r) => r.argv[0])).toEqual(['--forms=a=b', '--format=a=b', '--former=a=b']);
  const opts = { repair: true };
  expect((await resolveDynamicCompletion(cli, ['--formt'], opts)).candidates.map((item) => item.value)).toEqual([
    '--forms',
    '--format',
    '--former',
  ]);
  expect(cli.repair(['deployy']).map((r) => r.argv[0])).toEqual(['deploy', 'deployed', 'deply']);
  const inferred = command('app', { inferSubcommands: true, subcommands: [command('download'), command('doit')] });
  expect(inferred.repair(['do']).map((r) => r.argv[0])).toEqual(['doit', 'download']);
});

test('orders by edit count first and total distance second, retaining the verified result for dispatch', async () => {
  const calls: unknown[] = [];
  const cli = command('tool', {
    args: [
      option('format', parsers.enum(['html', 'markdown'])),
      option('former', parsers.literal('json')),
      option('forest', parsers.string),
    ],
    handler: ({ former }) => {
      calls.push(former);
    },
  });
  const argv = ['--formt=jsn'];
  const choices = cli.repair(argv);
  expect(choices.map((r) => [r.cost, ...r.argv])).toEqual([
    [1, '--forest=jsn'],
    [2, '--former=json'],
    [2, '--format=html'],
    [2, '--format=markdown'],
  ]);
  const diagnostic = await invoke(cli, argv, { repair: 'suggest', diagnostics: 'json' });
  expect(JSON.parse(diagnostic.stderr).repairs).toEqual(choices.map(({ cost, edits }) => ({ cost, edits })));
  expect((await invoke(cli, argv, { repair: () => 1 })).exitCode).toBe(0);
  expect(calls).toEqual(['json']);
});

test('ranks combined component choices across the full product and through subsequent editable inputs', () => {
  const env = parsers.enum(['protection', 'production']);
  const parser = parsers.tuple([parsers.enum(['safer', 'safe']), env], { separator: ':' });
  const cli = command('build', { args: [option('profile', parser)] });
  const argv = ['--profile=saf:prdouction'];
  const expected = ['safe:production', 'safer:production', 'safe:protection', 'safer:protection'].map(
    (s) => '--profile=' + s,
  );
  expect(cli.repair(argv).map((r) => r.argv[0])).toEqual(expected);
  const withInput = command('build', {
    args: [option('profile', parser), option('output', parsers.string, { required: true })],
  });
  expect(withInput.repairTemplates(argv).map((t) => t.fill('out')[0])).toEqual(expected);
  const compound = command('build', {
    args: [option('server', parsers.object({ name: parsers.string, env, port: parsers.integer }))],
  });
  const templates = compound.repairTemplates(['--server=name=web,env=prdouction']);
  expect(templates[0]?.fill('9000')).toEqual(['--server=name=web,env=production,port=9000']);
});

test('ranks completion typos by active fragment and keeps conflicts out of the results', async () => {
  const env = parsers.enum([
    'protection',
    { value: 'production', describe: 'Live' },
    { value: 'prdouction2', hide: true },
  ]);
  const cli = command('tool', {
    args: [option('env', env), option('envs', parsers.list(env)), flag('former'), flag('format'), flag('only')],
    conflicts: [['only', 'format']],
  });
  const opts = { repair: true };
  expect((await resolveDynamicCompletion(cli, ['--env=prdouction'], opts)).candidates).toEqual([
    { value: '--env=production', description: 'Live' },
    { value: '--env=protection' },
  ]);
  expect(
    (await resolveDynamicCompletion(cli, ['--envs=production,prdouction'], opts)).candidates.map((c) => c.value),
  ).toEqual(['--envs=production,production', '--envs=production,protection']);
  const result = await resolveDynamicCompletion(cli, ['--only', '--formt'], opts);
  expect(result.candidates.map((c) => c.value)).toEqual(['--former']);
  expect(result.conflicts).toEqual([{ value: '--format', reason: 'Conflicts with --only' }]);
});
