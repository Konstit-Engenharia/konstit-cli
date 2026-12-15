import {
  describe,
  expect,
  test,
} from 'bun:test';

import {
  command,
  count,
  flag,
  option,
  parsers,
} from '../../src';
import {
  resolveDynamicCompletion,
  type DynamicCompletionContext,
} from '../../src/completion/dynamic';

describe('dynamic completion request context', () => {
  test('ignores unknown config bindings during scanning', async () => {
    const cli = command('tool', {
      args: [option('query', parsers.string)],
    });
    const result = await resolveDynamicCompletion(cli, ['--query', ''], {
      config: { values: { unknown: 'ignored' } },
      env: {},
    });
    expect(result.argument?.name).toBe('query');
  });

  test('validates cursor bounds', async () => {
    const cli = command('tool');
    for (const cursor of [-1, 0.5, 2]) {
      // oxlint-disable-next-line typescript/await-thenable -- Bun async matchers must be awaited.
      await expect(resolveDynamicCompletion(cli, [''], { cursor })).rejects.toThrow('completion cursor');
    }
  });

  test('loads environment presence and supported values', async () => {
    const names = {
      enabled: 'KONSTIT_CLI_DYNAMIC_ENABLED',
      disabled: 'KONSTIT_CLI_DYNAMIC_DISABLED',
      invalidFlag: 'KONSTIT_CLI_DYNAMIC_INVALID_FLAG',
      count: 'KONSTIT_CLI_DYNAMIC_COUNT',
      invalidCount: 'KONSTIT_CLI_DYNAMIC_INVALID_COUNT',
      port: 'KONSTIT_CLI_DYNAMIC_PORT',
      broken: 'KONSTIT_CLI_DYNAMIC_BROKEN',
      tags: 'KONSTIT_CLI_DYNAMIC_TAGS',
    } as const;
    let context: DynamicCompletionContext | undefined;

    await withEnvironment(
      {
        [names.enabled]: '',
        [names.disabled]: 'off',
        [names.invalidFlag]: 'not-a-boolean',
        [names.count]: '3',
        [names.invalidCount]: '3.5',
        [names.port]: '8080',
        [names.broken]: 'bad',
        [names.tags]: 'one,two',
      },
      async () => {
        const cli = command('env', {
          args: [
            flag('enabled', { env: names.enabled }),
            flag('disabled', { env: names.disabled, negated: true }),
            flag('invalidFlag', { env: names.invalidFlag }),
            count('verbose', { env: names.count }),
            count('invalidCount', { env: names.invalidCount }),
            option('port', parsers.integer, { env: names.port }),
            option(
              'broken',
              parsers.custom('BROKEN', () => {
                throw new Error('invalid');
              }),
              { env: names.broken },
            ),
            option('tags', parsers.string, {
              repeatable: true,
              valueDelimiter: ',',
              env: names.tags,
            }),
            option('query', parsers.string, {
              complete: (received) => {
                context = received;
                return ['result'];
              },
            }),
          ],
        });

        await resolveDynamicCompletion(cli, ['--query', '']);
      },
    );

    expect(context?.values).toMatchObject({
      enabled: true,
      disabled: false,
      invalidFlag: true,
      verbose: 3,
      invalidCount: 0,
      port: 8080,
      broken: undefined,
      tags: ['one', 'two'],
    });
    expect(context?.rawValues).toMatchObject({
      port: ['8080'],
      broken: ['bad'],
      tags: ['one', 'two'],
    });
    expect(Object.isFrozen(context?.rawValues['tags'])).toBe(true);
  });

  test('uses parser hints and preserves cursor-selected argv', async () => {
    let context: DynamicCompletionContext | undefined;
    const parser = parsers.custom('PATH', (value) => value, {
      completionHint: 'directory',
    });
    const cli = command('cursor', {
      args: [
        option('path', parser, {
          complete: (received) => {
            context = received;
            return ['project'];
          },
        }),
      ],
    });

    const result = await resolveDynamicCompletion(cli, ['--path', 'pr', 'ignored'], { cursor: 1 });
    expect(result.candidates.map(({ value }) => value)).toEqual(['project']);
    expect(result.valueHint).toBe('directory');
    expect(context?.argv).toEqual(['--path', 'pr', 'ignored']);
    expect(context?.cursor).toBe(1);
  });
});

async function withEnvironment(values: Readonly<Record<string, string>>, callback: () => Promise<void>): Promise<void> {
  const previous = new Map<string, string | undefined>();
  for (const [name, value,] of Object.entries(values)) {
    previous.set(name, Bun.env[name]);
    Bun.env[name] = value;
  }
  try {
    await callback();
  } finally {
    for (const [name, value,] of previous) {
      if (value === undefined) {
        delete Bun.env[name];
      } else {
        Bun.env[name] = value;
      }
    }
  }
}
