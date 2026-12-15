import {
  expect,
  test,
} from 'bun:test';

import {
  colorFlag,
  command,
  describeCommand,
  diffCommands,
  flag,
  option,
  parsers,
  positional,
  type CommandMetadata,
} from '../../src/index.js';

test('compares saved snapshots with live commands and reports removals at the declaring path', () => {
  const previous = command('tool', {
    args: [option('profile', parsers.string, { global: true }), flag('trace', { hide: true })],
    subcommands: [
      command('repo', {
        subcommands: [command('clone', { visibleAliases: ['copy'], aliases: ['internal'], args: [flag('quiet')] })],
      }),
      command('old', { args: [flag('debug')], subcommands: [command('nested')] }),
    ],
  });
  const current = command('tool', {
    subcommands: [
      command('repo', { subcommands: [command('clone')] }),
      command('new', { args: [option('name', parsers.string, { required: true })] }),
    ],
  });
  const saved: CommandMetadata = JSON.parse(JSON.stringify(describeCommand(previous)));
  const changes = diffCommands(saved, current);
  expect(changes).toEqual(diffCommands(previous, describeCommand(current)));
  expect(changes.every(({ severity }) => severity === 'breaking')).toBe(true);
  expect(changes.map(({ kind, commandPath, argumentName }) => [kind, commandPath, argumentName])).toEqual([
    ['argument-removed', ['tool'], 'profile'],
    ['alias-removed', ['tool', 'repo', 'clone'], undefined],
    ['argument-removed', ['tool', 'repo', 'clone'], 'quiet'],
    ['command-removed', ['tool', 'old'], undefined],
  ]);
  expect(changes[1]).toMatchObject({ alias: 'copy' });
  expect(diffCommands(previous, current, { includeHidden: true })).toHaveLength(6);
  expect(diffCommands(previous, command('renamed'))).toMatchObject([
    { kind: 'command-removed', commandPath: ['tool'] },
  ]);
  expect(Object.isFrozen(changes)).toBe(true);
  expect(Object.isFrozen(changes[0])).toBe(true);
  expect(Object.isFrozen(changes[0]?.commandPath)).toBe(true);
  expect(Object.isFrozen(saved.path)).toBe(false);
  expect(JSON.parse(JSON.stringify(changes))).toEqual(changes);
});

test('checks accepted spellings, global scope and requiredness, including direct invocations', () => {
  const previous = command('app', {
    args: [
      option('port', parsers.integer, { short: 'p', aliases: ['listen', 'other'], global: true }),
      colorFlag('color'),
      positional('path', parsers.string, { required: 'without-subcommand' }),
    ],
    subcommands: [command('run')],
  });
  const current = command('app', {
    args: [
      option('port', parsers.integer, { long: 'listen', required: 'without-subcommand' }),
      flag('color', { long: 'colour' }),
      option('token', parsers.string, { required: true }),
      positional('path', parsers.string, { required: true }),
    ],
    subcommands: [command('start', { visibleAliases: ['run'] })],
  });
  const changes = diffCommands(previous, current);
  expect(changes.filter((change) => change.kind === 'alias-removed').map(({ alias }) => alias)).toEqual([
    '--other',
    '--port',
    '-p',
    '--color',
    '--no-color',
  ]);
  expect(changes).toContainEqual(
    expect.objectContaining({ kind: 'global-removed', argumentName: 'port', severity: 'breaking' }),
  );
  expect(changes.filter(({ kind }) => kind === 'argument-required')).toMatchObject([
    { argumentName: 'port', presence: 'without-subcommand', severity: 'breaking' },
    { argumentName: 'token', presence: 'required', severity: 'breaking' },
    { argumentName: 'path', presence: 'required', severity: 'breaking' },
  ]);
  expect(changes.some(({ kind }) => kind === 'command-removed')).toBe(false);
  expect(diffCommands(current, previous).some(({ kind }) => kind === 'argument-required')).toBe(false);
});

test('compares arity and repeatability independently of requiredness', () => {
  const previous = command('app', { args: [option('pair', parsers.string, { numArgs: 2 }), option('tag')] });
  const current = command('app', {
    args: [
      option('pair', parsers.string, { numArgs: { min: 1 } }),
      option('tag', parsers.string, { repeatable: true }),
    ],
  });
  const changes = diffCommands(previous, current);
  expect(changes).toMatchObject([
    {
      kind: 'arity-changed',
      argumentName: 'pair',
      severity: 'compatible',
      previous: { min: 2, max: 2, repeatable: false },
      current: { min: 1, max: null, repeatable: false },
    },
    { kind: 'arity-changed', argumentName: 'tag', severity: 'compatible', current: { repeatable: true } },
  ]);
  expect(diffCommands(current, previous).map(({ severity }) => severity)).toEqual(['breaking', 'breaking']);
  expect(changes[0]?.kind === 'arity-changed' && Object.isFrozen(changes[0].previous)).toBe(true);
});

test('classifies arity by containment, with any restriction taking precedence over widening', () => {
  const previous = command('app', {
    args: [
      option('min', parsers.string, { numArgs: { min: 2 } }),
      option('max', parsers.string, { numArgs: { min: 1, max: 2 } }),
      option('limit', parsers.string, { numArgs: { min: 1 } }),
      option('shift', parsers.string, { numArgs: { min: 1, max: 3 } }),
      option('repeat', parsers.string, { repeatable: true }),
    ],
  });
  const current = command('app', {
    args: [
      option('min', parsers.string, { numArgs: { min: 1 } }),
      option('max', parsers.string, { numArgs: { min: 1, max: 4 } }),
      option('limit', parsers.string, { numArgs: { min: 1, max: 4 } }),
      option('shift', parsers.string, { numArgs: { min: 2 } }),
      option('repeat', parsers.string, { numArgs: { min: 1, max: 2 } }),
    ],
  });
  expect(diffCommands(previous, current).map(({ argumentName, severity }) => [argumentName, severity])).toEqual([
    ['min', 'compatible'],
    ['max', 'compatible'],
    ['limit', 'breaking'],
    ['shift', 'breaking'],
    ['repeat', 'breaking'],
  ]);
  expect(diffCommands(current, previous).map(({ severity }) => severity)).toEqual([
    'breaking',
    'breaking',
    'compatible',
    'breaking',
    'breaking',
  ]);
});

test('lets CI select breaking findings from a mixed release without changing their order', () => {
  const previous = command('app', {
    args: [option('mode', parsers.string, { default: 'dev' }), option('tag'), flag('quiet')],
  });
  const current = command('app', {
    args: [option('mode', parsers.string, { default: 'prod' }), option('tag', parsers.string, { repeatable: true })],
  });
  const saved: CommandMetadata = JSON.parse(JSON.stringify(describeCommand(previous)));
  const changes = diffCommands(saved, current);
  expect(changes.map(({ severity }) => severity)).toEqual(['behavioral', 'compatible', 'breaking']);
  expect(changes.filter(({ severity }) => severity === 'breaking')).toMatchObject([
    { kind: 'argument-removed', argumentName: 'quiet' },
  ]);
  expect(changes).toEqual(diffCommands(previous, current));
});

test('compares nested choices, aliases, field defaults and requirements by accepted spelling', () => {
  const modes = parsers.enum([{ value: 'dev', aliases: ['local'] }, 'prod', { value: 'secret', hide: true }]);
  const previous = parsers.object({
    settings: {
      parser: parsers.record(modes, parsers.list(parsers.tuple([modes, parsers.integer]))),
      aliases: ['s', 'config'],
    },
    port: { parser: parsers.integer, default: 0 },
    legacy: parsers.string,
    token: { parser: parsers.string, required: false },
  });
  const current = parsers.object({
    config: {
      parser: parsers.record(
        parsers.enum(['DEV'], { ignoreCase: true }),
        parsers.list(parsers.tuple([parsers.enum(['dev', 'prod']), parsers.integer])),
      ),
      aliases: ['settings'],
    },
    port: { parser: parsers.integer, default: 42 },
    token: parsers.string,
    extra: parsers.boolean,
  });
  const before = command('tool', { args: [option('data', previous)] });
  const after = command('tool', { args: [option('data', current)] });
  const changes = diffCommands(before, after);
  expect(changes).toMatchObject([
    { kind: 'alias-removed', alias: 's', parserPath: ['fields', 'settings'] },
    { kind: 'alias-removed', alias: 'local', parserPath: ['fields', 'settings', 'key'] },
    { kind: 'choice-removed', choice: 'prod', severity: 'breaking', parserPath: ['fields', 'settings', 'key'] },
    { kind: 'alias-removed', alias: 'local', parserPath: ['fields', 'settings', 'value', 'item', 'items', 0] },
    { kind: 'default-changed', severity: 'behavioral', parserPath: ['fields', 'port'] },
    { kind: 'field-removed', severity: 'breaking', parserPath: ['fields', 'legacy'] },
    { kind: 'field-required', severity: 'breaking', parserPath: ['fields', 'token'] },
    { kind: 'field-required', severity: 'breaking', parserPath: ['fields', 'extra'] },
  ]);
  expect(Object.isFrozen(changes[0]?.parserPath)).toBe(true);
  expect(JSON.stringify(changes)).not.toContain('secret');
  expect(diffCommands(before, after, { includeHidden: true })).toHaveLength(changes.length + 2);
});

test('compares choices across reordered union branches including nested literals', () => {
  const previous = parsers.union(parsers.literal('auto'), parsers.union(parsers.literal('legacy'), parsers.integer));
  const current = parsers.union(parsers.integer, parsers.enum(['auto', 'new']));
  expect(
    diffCommands(
      command('app', { args: [option('jobs', previous)] }),
      command('app', { args: [option('jobs', current)] }),
    ),
  ).toMatchObject([{ kind: 'choice-removed', choice: 'legacy', parserPath: ['alternatives', 1, 'alternatives', 0] }]);
});

test('detects ordered collection, scalar, missing, removed and conditional defaults without disclosing values', () => {
  const app = (changed: boolean) =>
    command('app', {
      args: [
        option('mode', parsers.string, { default: changed ? 'new' : 'old' }),
        option('tag', parsers.string, { repeatable: true, defaultValues: changed ? ['a', 'b'] : ['b', 'a'] }),
        option('format', parsers.string, { defaultMissing: changed ? 'json' : 'text' }),
        option('data', parsers.json(), { default: changed ? { x: [1, 2], y: 3 } : { y: 3, x: [1, 2] } }),
        option('secret', parsers.string, { sensitive: true, default: changed ? 'private2' : 'private1' }),
        option('count', parsers.integer, changed ? {} : { default: 0 }),
      ],
      defaultIf: [{ source: 'mode', equals: 'dev', target: 'format', value: changed ? 'csv' : 'json' }],
    });
  const changes = diffCommands(app(false), app(true));
  expect(changes.every(({ severity }) => severity === 'behavioral')).toBe(true);
  expect(changes).toMatchObject([
    { kind: 'default-changed', argumentName: 'mode', defaultKind: 'value' },
    { kind: 'default-changed', argumentName: 'tag', defaultKind: 'value' },
    { kind: 'default-changed', argumentName: 'format', defaultKind: 'missing' },
    { kind: 'default-changed', argumentName: 'format', defaultKind: 'conditional' },
    { kind: 'default-changed', argumentName: 'count', defaultKind: 'value' },
  ]);
  expect(JSON.stringify(changes)).not.toContain('private');
});

test('compares conflicts by pair across groups, exclusive arguments and direct declarations', () => {
  const args = [flag('a'), flag('b'), flag('c'), flag('d')] as const;
  const previous = command('app', {
    args,
    conflicts: [
      ['b', 'a'],
      ['c', 'b'],
    ],
  });
  const current = command('app', {
    args,
    conflicts: [['a', 'b', 'c']],
    groups: [{ name: 'input', members: ['a', 'c'], conflicts: ['d'] }],
    exclusive: ['d'],
  });
  const changes = diffCommands(previous, current);
  expect(changes).toMatchObject([
    { kind: 'conflict-added', arguments: ['a', 'c'] },
    { kind: 'conflict-added', arguments: ['a', 'd'] },
    { kind: 'conflict-added', arguments: ['b', 'd'] },
    { kind: 'conflict-added', arguments: ['c', 'd'] },
  ]);
  expect(diffCommands(current, previous)).toEqual([]);
});

test('compares conditional requirements, group dependencies and command-level rules', () => {
  const args = [
    option('mode'),
    option('input', parsers.string, { repeatable: true }),
    flag('a'),
    flag('b'),
    flag('c'),
  ] as const;
  const subcommands = [command('run')] as const;
  const previous = command('app', { args, subcommands, requiresIf: [['mode', 'old', 'a']] });
  const current = command('app', {
    args,
    subcommands,
    requires: [['mode', 'a']],
    requiresIf: [
      ['mode', 'new', 'a'],
      ['mode', 'pair', 'input', { exactValues: 2 }],
    ],
    requiresValue: [['b', 'mode', 'preview']],
    requiredIfAny: [
      {
        conditions: [
          ['a', true],
          ['b', true],
        ],
        target: 'mode',
      },
    ],
    requiredIfAll: [
      {
        conditions: [
          ['b', true],
          ['c', true],
        ],
        target: 'input',
      },
    ],
    requiredUnlessPresent: [{ target: 'input', alternatives: ['a', 'b'] }],
    requiredUnlessAll: [{ target: 'mode', alternatives: ['a', 'c'] }],
    groups: [{ name: 'group', members: ['b', 'c'], required: true, multiple: true, requires: ['a'] }],
    requiresGroup: [['mode', 'group']],
    subcommandRequired: true,
    defaultToHelp: true,
    argsConflictWithSubcommands: true,
  });
  const changes = diffCommands(previous, current);
  expect(changes[0]).toMatchObject({ kind: 'conflict-added', arguments: [], severity: 'breaking' });
  expect(changes.filter(({ severity }) => severity !== 'breaking')).toMatchObject([
    { kind: 'requirement-added', rule: 'defaultToHelp', severity: 'behavioral' },
  ]);
  expect(changes.filter((change) => change.kind === 'requirement-added').map(({ rule }) => rule)).toEqual([
    'requires',
    'requiresIf',
    'requiresIf',
    'requiresValue',
    'requiredIfAny',
    'requiredIfAll',
    'requiredUnlessPresent',
    'requiredUnlessAll',
    'requiredGroup',
    'requires',
    'requires',
    'requiresGroup',
    'subcommandRequired',
    'defaultToHelp',
  ]);
  expect(diffCommands(current, current)).toEqual([]);
});

test('tracks conditional counts and default priority while keeping comparison values private', () => {
  const args = [option('mode'), option('tag', parsers.string, { repeatable: true }), option('format')] as const;
  const rule = { source: 'mode', target: 'format', value: 'private-default' } as const;
  const special = { ...rule, equals: 'private-mode', value: 'special' } as const;
  const previous = command('tool', {
    args,
    defaultIf: [special, rule],
    requiresIf: [['mode', 'private-mode', 'tag', { minValues: 1 }]],
  });
  const current = command('tool', {
    args,
    defaultIf: [rule, special],
    requiresIf: [['mode', 'private-mode', 'tag', { minValues: 2 }]],
  });
  const changes = diffCommands(describeCommand(previous), describeCommand(current));
  expect(changes).toMatchObject([
    { kind: 'default-changed', argumentName: 'format', defaultKind: 'conditional' },
    { kind: 'requirement-added', arguments: ['mode', 'tag'], rule: 'requiresIf' },
  ]);
  expect(changes[1]?.kind === 'requirement-added' && Object.isFrozen(changes[1].arguments)).toBe(true);
  expect(JSON.stringify(changes)).not.toContain('private');
});

test('ignores presentation, additions and reordered conditions without calling parsers', () => {
  let calls = 0;
  const custom = parsers.custom('label', (value) => {
    calls++;
    return value;
  });
  const args = [option('mode', custom), flag('a'), flag('b')] as const;
  const previous = command('tool', {
    args,
    requiredIfAny: [
      {
        conditions: [
          ['a', true],
          ['b', true],
        ],
        target: 'mode',
      },
    ],
    requiredUnlessAll: [{ alternatives: ['a', 'b'], target: 'mode' }],
  });
  const current = command('tool', {
    about: 'New description',
    version: '2.0.0',
    args: [...args, flag('new')],
    requiredIfAny: [
      {
        conditions: [
          ['b', true],
          ['a', true],
        ],
        target: 'mode',
      },
    ],
    requiredUnlessAll: [{ alternatives: ['b', 'a'], target: 'mode' }],
  });
  expect(diffCommands(previous, current)).toEqual([]);
  expect(calls).toBe(0);
});
