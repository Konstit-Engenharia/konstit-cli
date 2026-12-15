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

const mode = parsers.enum([{ value: 'fast', aliases: ['f'] }, 'safe', { value: 'private', hide: true }]);
const transform = parsers.pair(parsers.list(parsers.integer), parsers.list(mode), { separator: '=>' });

test('repairs only failed components across repeats, option attachments and value delimiters', () => {
  const cli = command('transform', {
    args: [option('step', transform, { repeatable: true, valueDelimiter: ';', short: 's', aliases: ['action'] })],
  });
  for (const prefix of ['--step=', '--action=', '-s', '-s=', '']) {
    const start = ['--step', '1=>safe', ...(!prefix ? ['--step'] : [])];
    const argv = [...start, prefix + '2=>fast;03,4=>f,bad,safe;5=>f'];
    const repairs = cli.repair(argv);
    expect(repairs.map((r) => r.argv)).toEqual(
      ['fast', 'safe'].map((choice) => [...start, prefix + '2=>fast;03,4=>f,' + choice + ',safe;5=>f']),
    );
    expect(repairs[0]?.cost).toBe(1);
    expect(repairs[0]?.edits).toEqual([
      { type: 'set', index: start.length, token: prefix + '2=>fast;03,4=>f,fast,safe;5=>f' },
    ]);
    expect(argv.at(-1)).toContain('bad');
  }
  const columns = command('pick', {
    args: [positional('modes', mode, { numArgs: 3, valueDelimiter: ',' })],
  });
  expect(columns.repair(['safe,bad,f'])[0]?.argv).toEqual(['safe,fast,f']);
  expect(columns.repair(['safe,f'])[0]?.argv).toEqual(['safe,f', 'fast']);
});

test('fills nested object fields in one token and keeps aliases, defaults and literal placeholder text', () => {
  const server = parsers.object(
    {
      host: { parser: parsers.string, aliases: ['h'] },
      port: parsers.integer,
      secure: { parser: parsers.boolean, default: false },
      user: { parser: parsers.string, required: false },
    },
    { separator: '::', keyValueSeparator: '=>', ignoreCase: true },
  );
  const cli = command('deploy', {
    args: [option('app', parsers.object({ name: parsers.string, server, mode }), { required: true }), flag('dry')],
  });
  const argv = ['--app=server=H=><PORT>::port=>bad,mod=safe', '--dry'];
  const [template,] = cli.repairTemplates(argv);
  expect(template?.argv).toEqual(['--app=server=H=><PORT>::port=><PORT>,mode=safe,name=<NAME>', '--dry']);
  expect(template?.inputs.map((slot) => [slot.index, slot.valuePath])).toEqual([
    [0, ['server', 'port']],
    [0, ['name']],
  ]);
  expect(template?.input.parse('8080')).toBe(8080);
  expect(() => template?.input.parse('invalid')).toThrow();
  expect(() => template?.inputs[1]?.parse('a,mode=fast')).toThrow();
  expect(template?.fill(['8080', 'a=b'])).toEqual(['--app=server=H=><PORT>::port=>8080,mode=safe,name=a=b', '--dry']);
  expect(template?.validate(['8080', 'ok'])).toMatchObject({
    type: 'value',
    value: { app: { server: { host: '<PORT>', port: 8080, secure: false }, name: 'ok', mode: 'safe' } },
  });
  expect(template?.validate(['no', 'ok'])).toMatchObject({ type: 'error', error: { valuePath: ['server', 'port'] } });
  expect(cli.repairTemplates([]).map((t) => t.argv)).toEqual([
    ['--app=name=<NAME>,server=host=><HOST>::port=><PORT>,mode=fast'],
    ['--app=name=<NAME>,server=host=><HOST>::port=><PORT>,mode=safe'],
  ]);
  expect(cli.repairTemplates(['--app=name=x,server=host=>abc,mode=safe'])[0]?.fill('80')).toEqual([
    '--app=name=x,server=host=>abc::port=>80,mode=safe',
  ]);
  expect(cli.repairTemplates(['--app=server=host=>x::host=>y'])).toEqual([]);
});

test('prompts by tuple field and retries invalid answers without disturbing the other slots', async () => {
  const calls: unknown[] = [];
  const cli = command('task', {
    args: [
      option(
        'job',
        parsers.tuple([parsers.string, parsers.integer, parsers.integer, parsers.literal('run')], { separator: ':' }),
      ),
    ],
    handler: ({ job }) => {
      calls.push(job);
    },
  });
  const argv = ['--job=web'];
  expect(cli.repairTemplates(argv)[0]?.fill(['2', '3'])).toEqual(['--job=web:2:3:run']);
  const answers = ['1', 'bad', '2', '3:4', '3'];
  const prompts: unknown[] = [];
  const result = await invoke(cli, argv, {
    repair: 'interactive',
    prompt: ({ valuePath, message }) => {
      prompts.push(valuePath);
      if (valuePath) {
        expect(message).toContain('job (item ' + valuePath[0] + ')');
      }
      return answers.shift();
    },
  });
  expect(result.exitCode).toBe(0);
  expect(calls).toEqual([['web', 2, 3, 'run']]);
  expect(prompts).toEqual([undefined, [2], [2], [3], [3]]);
  const json = await invoke(cli, argv, { repair: 'suggest', diagnostics: 'json' });
  expect(JSON.parse(json.stderr).repairTemplates[0].inputs[0]).toMatchObject({
    valuePath: [2],
    offset: '--job=web:'.length,
  });
});

test('repairs record keys and values, pair separators, unions, empty list items and required compounds', () => {
  const cli = command('queue', {
    args: [
      option('queues', parsers.record(mode, parsers.union(parsers.literal('auto'), parsers.integer))),
      option('env', parsers.keyValue),
      option('route', parsers.union(parsers.literal('auto'), parsers.pair(parsers.string, mode))),
      option('steps', parsers.list(mode)),
      option('pair', parsers.pair(mode, parsers.boolean)),
    ],
  });
  expect(cli.repair(['--queues=f=4,typo=bad']).map((r) => r.argv)).toEqual([['--queues=f=4,safe=auto']]);
  expect(cli.repair(['--route=web=bad'])[0]?.argv).toEqual(['--route=web=fast']);
  expect(cli.repair(['--pair=fast']).map((r) => r.argv)).toEqual([['--pair=fast=true'], ['--pair=fast=false']]);
  expect(cli.repair(['--steps=f,,safe'])[0]?.argv).toEqual(['--steps=f,fast,safe']);
  expect(cli.repairTemplates(['--env=NAME'])[0]?.fill('a=b')).toEqual(['--env=NAME=a=b']);
  expect(cli.repairTemplates(['--env'])[0]?.fill(['USER', 'ada'])).toEqual(['--env=USER=ada']);
  expect(cli.repair(['--pair=bad=bad']).map((r) => r.argv[0])).toEqual([
    '--pair=fast=true',
    '--pair=fast=false',
    '--pair=safe=true',
    '--pair=safe=false',
  ]);
  const spec = command('steps', {
    args: [flag('go'), option('transform', transform)],
    requires: [['go', 'transform']],
  });
  const [template,] = spec.repairTemplates(['--go']);
  expect(template?.input.valuePath).toEqual(['key', 1]);
  expect(template?.fill('3')).toEqual(['--go', '--transform=3=>fast']);
  expect(spec.repairTemplates(['--transform=1,bad,3=>f,safe'])[0]?.fill('2')).toEqual(['--transform=1,2,3=>f,safe']);
});

test('retries only the duplicate record key after validating the assembled answer', async () => {
  const calls: unknown[] = [];
  const cli = command('ports', {
    args: [option('ports', parsers.record(parsers.string, parsers.integer))],
    handler: ({ ports }) => {
      calls.push(ports);
    },
  });
  const answers = ['1', 'web', 'web', 'api'];
  const prompts: unknown[] = [];
  const result = await invoke(cli, ['--ports==80,=443'], {
    repair: 'interactive',
    prompt: ({ valuePath }) => {
      prompts.push(valuePath);
      return answers.shift();
    },
  });
  expect(result.exitCode).toBe(0);
  expect(prompts).toEqual([undefined, [1, 'key'], [2, 'key'], [2, 'key']]);
  expect(calls).toEqual([{ web: 80, api: 443 }]);
});

test('leaves literal trailing inputs untouched', () => {
  const cli = command('forward', {
    args: [positional('args', parsers.list(mode), { trailingVarArg: true, literal: true })],
  });
  expect(cli.repair(['f,bad'])).toEqual([]);
  expect(cli.repairTemplates(['f,bad'])).toEqual([]);
});

test('respects wrappers and bounds, and never drops ambiguous input or exposes sensitive values', async () => {
  const cli = command('deploy', {
    args: [
      option('server', parsers.object({ mode })),
      option('ids', parsers.list(parsers.integer, { maxItems: 2 })),
      option('steps', parsers.list(parsers.integer)),
      option('pair', parsers.pair(parsers.list(parsers.integer, { maxItems: 1 }), mode)),
      option('password', transform, { sensitive: true }),
      option(
        'mapped',
        parsers.map(transform, (p) => p.value, { completions: ['1=>safe'] }),
      ),
      option(
        'restricted',
        parsers.refine(parsers.list(mode), (v) => !v.includes('fast'), 'unsafe'),
      ),
    ],
  });
  for (const argv of [
    ['--server=unknown=f'],
    ['--server=mode=f,mode=safe'],
    ['--server==x'],
    ['--ids=1,2,3'],
    ['--pair=1,2=f'],
    ['--steps=,,,,,,'],
    ['--password=secret=>bad'],
  ]) {
    expect(cli.repair(argv)).toEqual([]);
    expect(cli.repairTemplates(argv)).toEqual([]);
  }
  expect(
    (await invoke(cli, ['--password=secret=>bad'], { repair: 'suggest', diagnostics: 'json' })).stderr,
  ).not.toContain('secret');
  expect(cli.repair(['--mapped=broken'])[0]?.argv).toEqual(['--mapped=1=>safe']);
  expect(cli.repair(['--restricted=bad']).map((r) => r.argv)).toEqual([['--restricted=safe']]);
});

test('dynamic typo repair preserves the active component prefix without parsing the unfinished token', async () => {
  const cli = command('tool', {
    args: [
      option(
        'steps',
        parsers.list(
          parsers.map(mode, () => {
            throw Error('unfinished');
          }),
        ),
        { valueDelimiter: ';', repeatable: true },
      ),
      positional('pair', parsers.pair(parsers.string, mode)),
    ],
  });
  const complete = async (word: string, repair = true) =>
    (await resolveDynamicCompletion(cli, [word], { repair })).candidates.map((c) => c.value);
  expect(await complete('--steps=f;safe,fst')).toEqual(['--steps=f;safe,fast']);
  expect(await complete('--steps=f;safe,fst', false)).toEqual([]);
  expect(await complete('--steps=f;safe,privat')).toEqual([]);
  expect(await complete('key=sae')).toEqual(['key=safe']);
});
