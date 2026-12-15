import {
  expect,
  test,
} from 'bun:test';

import {
  colorFlag,
  command,
  count,
  flag,
  option,
  parsers,
  positional,
  validateConfig,
  type CommandConfig,
  type InferConfig,
} from '../../src/index.js';

const cli = command('tool', {
  args: [
    flag('local'),
    count('verbose', { global: true }),
    colorFlag('color'),
    option('max-items', parsers.integer, { aliases: ['limit'], global: true }),
  ],
  camelCaseArgs: true,
  subcommands: [
    command('files', {
      aliases: ['f'],
      args: [flag('force', { global: true }), option('dir')],
      subcommands: [
        command('show', {
          args: [
            positional('path', parsers.string, { required: true }),
            option('enabled', parsers.boolean),
            option('id', parsers.integer, { repeatable: true }),
          ],
        }),
      ],
    }),
  ],
});

type Config = InferConfig<typeof cli>;

test('accepts raw config values, nested commands and inherited globals', () => {
  const config = {
    $schema: './tool.schema.json',
    values: { 'local': false, 'verbose': 1, 'max-items': '5' },
    subcommands: {
      files: {
        values: { dir: '.', color: false },
        subcommands: {
          show: {
            values: {
              'verbose': 3,
              'force': true,
              'max-items': ['2'],
              'enabled': 'true',
              'path': 'data',
              'id': ['1', '2'],
            },
          },
        },
      },
    },
  } as const satisfies Config;
  const typed: Config = config;
  const raw: CommandConfig = typed;
  expect(validateConfig(cli, raw).valid).toBe(true);
  expect(cli.parse(['files', 'show'], { config: typed, env: {} })).toMatchObject({
    value: {
      'verbose': 3,
      'max-items': 2,
      'subcommand': { args: { force: true, subcommand: { args: { enabled: true, id: [1, 2] } } } },
    },
  });
});

export function _configTypes() {
  const check = (_config: Config) => {};
  check({ subcommands: { files: { subcommands: { show: {} } } } });
  // @ts-expect-error use the declaration name, not the handler key
  check({ values: { maxItems: '3' } });
  // @ts-expect-error long aliases are not config keys
  check({ values: { limit: '3' } });
  // @ts-expect-error child arguments are not visible in the parent
  check({ values: { force: true } });
  // @ts-expect-error numeric options take raw strings
  check({ values: { 'max-items': 3 } });
  // @ts-expect-error counters require numbers
  check({ values: { verbose: '1' } });
  // @ts-expect-error flags require booleans
  check({ values: { local: 'true' } });
  // @ts-expect-error only canonical subcommand names are accepted
  check({ subcommands: { f: {} } });
  // @ts-expect-error $schema is root-only
  check({ subcommands: { files: { $schema: './files.schema.json' } } });
  // @ts-expect-error locals are not inherited
  check({ subcommands: { files: { values: { local: false } } } });
  // @ts-expect-error boolean options still accept raw strings
  check({ subcommands: { files: { subcommands: { show: { values: { enabled: true } } } } } });
  // @ts-expect-error leaves have no subcommands
  check({ subcommands: { files: { subcommands: { show: { subcommands: { unknown: {} } } } } } });
  const empty = command('empty');
  // @ts-expect-error no argument keys on an empty command
  ({ values: { unknown: 'bad' } }) satisfies InferConfig<typeof empty>;
}
