import {
  expect,
  test,
} from 'bun:test';

import {
  command,
  count,
  flag,
  option,
  parsers,
  positional,
} from '../../src';
import { resolveDynamicCompletion } from '../../src/completion';
import { invoke } from '../../src/testing';

test('one template preserves positions across separator edits and returns inferred parser results', async () => {
  const cli = command('copy', {
    args: [
      positional('path', parsers.string, { required: true }),
      option('port', parsers.integer, { required: true }),
      option('range', parsers.integer, { numArgs: 2, required: true }),
    ],
  });
  const argv = ['--'];
  const templates = cli.repairTemplates(argv);
  expect(templates).toHaveLength(1);
  const template = templates[0]!;
  expect(template.inputs.map((i) => [i.argumentName, i.index])).toEqual([
    ['path', 4],
    ['port', 0],
    ['range', 1],
    ['range', 2],
  ]);
  expect(template.input).toBe(template.inputs[0]!);
  expect(() => template.fill('only')).toThrow(RangeError);
  const values = ['a file', '8080', '1', '3'];
  expect(template.fill(values)).toEqual(['--port=8080', '--range=1', '3', '--', 'a file']);
  const result = template.validate(values);
  if (result.type !== 'value') {
    throw Error('invalid result');
  }
  const port: number = result.value.port;
  expect(port).toBe(8080);
  expect(result.value.range).toEqual([1, 3]);
  expect(template.validate(['a', 'not-an-int', '1', '3'])).toMatchObject({
    type: 'error',
    error: { argumentName: 'port' },
  });
  expect(template.argv).toEqual(['--port=<PORT>', '--range=<RANGE>', '<RANGE>', '--', '<PATH>']);
  expect(cli.repair(argv)).toEqual([]);
  expect(argv).toEqual(['--']);
  const { stderr } = await invoke(cli, argv, { repair: 'suggest', diagnostics: 'json' });
  expect(JSON.parse(stderr).repairTemplates[0].inputs).toHaveLength(4);
});

test('resumes partial multi-value options and positionals, with no speculative validation of placeholders', () => {
  let validated = 0;
  const cli = command('merge', {
    args: [
      option(
        'key',
        parsers.custom('Key', (raw) => {
          if (raw.includes('<')) {
            throw Error('placeholder passed to parser');
          }
          return raw;
        }),
        { required: true },
      ),
      option('pair', parsers.integer, { numArgs: 2 }),
      flag('quiet'),
    ],
    validate: () => {
      validated++;
    },
  });
  const template = cli.repairTemplates(['--pair=2', '--quiet'])[0]!;
  expect(template.fill(['3', 'K'])).toEqual(['--pair=2', '3', '--quiet', '--key=K']);
  expect(validated).toBe(0);
  expect(template.validate(['3', 'K']).type).toBe('value');
  expect(validated).toBe(1);
  const coords = command('shape', { args: [positional('coords', parsers.integer, { numArgs: 2, required: true })] });
  expect(coords.repairTemplates(['3'])[0]?.fill('4')).toEqual(['3', '4']);
  const delimited = command('shape', {
    args: [option('points', parsers.integer, { numArgs: 2, valueDelimiter: ',' })],
  });
  expect(delimited.repairTemplates(['--points', '3'])[0]?.fill('4')).toEqual(['--points', '3', '4']);
});

test('combines dependencies but keeps mutually exclusive alternatives separate', () => {
  const cli = command('ship', {
    args: [flag('send'), option('host'), option('user'), option('path'), option('bucket')],
    requires: [
      ['send', 'host'],
      ['host', 'user'],
    ],
    groups: [{ name: 'dest', members: ['path', 'bucket'] }],
    requiresGroup: [['user', 'dest']],
  });
  const choices = cli.repairTemplates(['--send']);
  expect(choices.map((c) => c.inputs.map((i) => i.argumentName))).toEqual([
    ['host', 'user', 'path'],
    ['host', 'user', 'bucket'],
  ]);
  expect(choices[1]?.validate(['host', 'alice', 'abc']).type).toBe('value');
});

test('interactive editing retries a failed field and rechecks command validation without losing other answers', async () => {
  const calls: unknown[] = [];
  const cli = command('connect', {
    args: [option('port', parsers.integer, { required: true }), option('user', parsers.string, { required: true })],
    validate: ({ port }) => (port < 1 ? { argumentName: 'port', message: 'port must be positive' } : undefined),
    handler: (args) => {
      calls.push([args.port, args.user]);
    },
  });
  const answers = ['1', 'bad', '0', 'ada', '42'];
  const prompts: string[] = [];
  const result = await invoke(cli, [], {
    repair: 'interactive',
    prompt: (req) => {
      prompts.push(req.argumentName);
      return answers.shift();
    },
  });
  expect(result.exitCode).toBe(0);
  expect(prompts).toEqual(['repair', 'port', 'port', 'user', 'port']);
  expect(calls).toEqual([[42, 'ada']]);
  const cancel = ['1', '100', ''];
  expect((await invoke(cli, [], { repair: 'interactive', prompt: () => cancel.shift() })).exitCode).toBe(2);
  expect(calls).toHaveLength(1);
});

test('repair-aware completion filters aliases, groups, exclusive and repeated switches with reasons', async () => {
  const cli = command('copy', {
    args: [
      flag('stream', { short: 's' }),
      flag('quiet', { short: 'q', aliases: ['silent'] }),
      flag('json'),
      flag('yaml'),
      flag('stdin'),
      count('verbose'),
    ],
    conflicts: [['stream', 'quiet']],
    groups: [{ name: 'format', members: ['json', 'yaml'], conflicts: ['stream'] }],
    exclusive: ['stdin'],
  });
  const options = { repair: true };
  const result = await resolveDynamicCompletion(cli, ['-s', ''], options);
  expect(result.candidates.map((c) => c.value)).toEqual(['--verbose', '-h', '--help']);
  expect(result.conflicts).toContainEqual({ value: '--silent', reason: 'Conflicts with --stream' });
  expect(result.conflicts).toContainEqual({ value: '-s', reason: 'Already supplied' });
  expect(result.conflicts).toContainEqual({ value: '--yaml', reason: 'Conflicts with --stream' });
  expect(Object.isFrozen(result.conflicts)).toBe(true);
  expect((await resolveDynamicCompletion(cli, ['--json', '--ya'], options)).conflicts).toEqual([
    {
      value: '--yaml',
      reason: 'Conflicts with --json',
    },
  ]);
  expect((await resolveDynamicCompletion(cli, ['--json', '--strea'], options)).candidates).toEqual([]);
  expect((await resolveDynamicCompletion(cli, ['--stdin', ''], options)).candidates.map((c) => c.value)).toEqual([
    '-h',
    '--help',
  ]);
  expect((await resolveDynamicCompletion(cli, ['-s', '--qiet'], options)).candidates).toEqual([]);
  expect((await resolveDynamicCompletion(cli, ['-s', '--q'])).candidates.map((c) => c.value)).toEqual(['--quiet']);
});

test('explanations respect config, environment, hidden arguments, overrides and value providers', async () => {
  const cli = command('login', {
    args: [
      option('token', parsers.string, { env: 'TOKEN', sensitive: true, hide: true }),
      option('profile', parsers.string, {
        complete: () => {
          throw Error('unreachable');
        },
      }),
      flag('anonymous'),
      flag('reset'),
    ],
    conflicts: [
      ['token', 'profile'],
      ['token', 'reset'],
      ['anonymous', 'profile'],
    ],
    overrides: [['reset', 'token']],
  });
  const opts = { repair: true, env: { TOKEN: 'secret' } };
  const blocked = await resolveDynamicCompletion(cli, ['--profile='], opts);
  expect(blocked.candidates).toEqual([]);
  expect(blocked.conflicts).toEqual([{ value: '--profile', reason: 'Conflicts with another argument' }]);
  expect((await resolveDynamicCompletion(cli, ['--res'], opts)).candidates.map((c) => c.value)).toEqual(['--reset']);
  expect(
    (await resolveDynamicCompletion(cli, ['--pr'], { repair: true, config: { values: { anonymous: true } } }))
      .conflicts?.[0]?.reason,
  ).toBe('Conflicts with --anonymous');
});

test('subcommand rules use local inputs and the correct inherited scope', async () => {
  const child = command('go', {
    visibleAliases: ['start'],
    args: [flag('local'), flag('use'), option('path', parsers.string, { describe: 'Input file' })],
    requires: [['use', 'path']],
  });
  const cli = command('tool', {
    args: [flag('offline', { global: true }), flag('remote', { global: true }), flag('list')],
    conflicts: [['offline', 'remote']],
    argsConflictWithSubcommands: true,
    subcommands: [child],
  });
  const opts = { repair: true };
  expect((await resolveDynamicCompletion(cli, ['--list', 'g'], opts)).conflicts).toEqual([
    {
      value: 'go',
      reason: 'Conflicts with --list',
    },
  ]);
  expect((await resolveDynamicCompletion(cli, ['--list', 'st'], opts)).conflicts?.[0]?.value).toBe('start');
  const result = await resolveDynamicCompletion(cli, ['--offline', 'go', '--use', ''], opts);
  expect(result.conflicts).toContainEqual({ value: '--remote', reason: 'Conflicts with --offline' });
  expect(result.candidates[0]).toEqual({ value: '--path', description: 'Required by --use · Input file' });
  expect(result.candidates.map((c) => c.value)).toContain('--local');
});

test('conditional repeatable counts append tokens and preserve completed occurrences', () => {
  const cli = command('export', {
    args: [flag('many'), option('tag', parsers.string, { repeatable: true })],
    requiresIf: [['many', true, 'tag', { minValues: 3 }]],
  });
  const [template,] = cli.repairTemplates(['--many', '--tag=A']);
  expect(template?.fill(['B', 'C'])).toEqual(['--many', '--tag=A', '--tag=B', '--tag=C']);
  expect(template?.validate(['B', 'C'])).toMatchObject({ type: 'value', value: { tag: ['A', 'B', 'C'] } });
});

test('conflict descriptions supplement help and do not suppress the second value of an option', async () => {
  const cli = command('tool', {
    args: [
      option('pair', parsers.enum(['one', 'two']), { numArgs: 2, describe: 'Select two' }),
      flag('auto'),
      flag('only'),
    ],
    conflicts: [['pair', 'auto']],
    exclusive: ['only'],
  });
  const opts = { repair: true };
  const result = await resolveDynamicCompletion(cli, [''], opts);
  expect(result.candidates.find((c) => c.value === '--pair')?.description).toBe(
    'Select two · Conflicts with --auto, --only',
  );
  expect(result.candidates.find((c) => c.value === '--only')?.description).toBe('Use alone');
  expect((await resolveDynamicCompletion(cli, ['--pair', 'one', 't'], opts)).candidates).toEqual([{ value: 'two' }]);
});

test('returns a command validation error on a field outside the editable template', async () => {
  const cli = command('tool', {
    args: [option('name', parsers.string, { required: true }), flag('dry')],
    validate: () => ({ argumentName: 'dry', message: 'cannot save' }),
  });
  const answers = ['1', 'ok'];
  const result = await invoke(cli, [], { repair: 'interactive', prompt: () => answers.shift() });
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain('cannot save');
});

test('confirms new requirements discovered after a typed answer', async () => {
  const called: unknown[] = [];
  const cli = command('tool', {
    args: [
      option('mode', parsers.string, { required: true }),
      option('file'),
      flag('network'),
      option('key', parsers.string, { sensitive: true }),
    ],
    requiresIf: [
      ['mode', 'save', 'file'],
      ['mode', 'send', 'network'],
      ['mode', 'private', 'key'],
    ],
    handler: ({ mode, file, network }) => {
      called.push([mode, file, network]);
    },
  });
  const run = (...answers: string[]) => invoke(cli, [], { repair: 'interactive', prompt: () => answers.shift() });
  expect((await run('1', 'save', '1', 'out.csv')).exitCode).toBe(0);
  expect((await run('1', 'send', '1')).exitCode).toBe(0);
  expect((await run('1', 'save', '')).exitCode).toBe(2);
  expect((await run('1', 'private')).exitCode).toBe(2);
  expect(called).toEqual([
    ['save', 'out.csv', false],
    ['send', undefined, true],
  ]);
});
