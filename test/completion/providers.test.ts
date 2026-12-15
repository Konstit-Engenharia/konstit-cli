import {
  describe,
  expect,
  test,
} from 'bun:test';

import {
  command,
  option,
  parsers,
} from '../../src';
import {
  resolveDynamicCompletion,
  type DynamicCompletionProvider,
} from '../../src/completion/dynamic';

describe('provider results and candidate filtering', () => {
  test('can disable filtering and deduplicates by candidate value', async () => {
    const cli = command('filter', {
      args: [
        option('value', parsers.string, {
          valueHint: 'file',
          complete: () => [
            { value: 'alpha', description: 'first' },
            { value: 'alpha', description: 'duplicate' },
            'beta',
          ],
        }),
      ],
    });
    const result = await resolveDynamicCompletion(cli, ['--value', 'z'], { filter: false });
    expect(result.candidates).toEqual([{ value: 'alpha', description: 'first' }, { value: 'beta' }]);
    expect(result.valueHint).toBe('file');
  });

  test('rejects invalid provider results and candidates', async () => {
    const invalidResults: readonly unknown[] = ['single', null, {}, 42];
    for (const invalidResult of invalidResults) {
      const cli = command('invalid', {
        args: [
          option('value', parsers.string, {
            complete: (() => invalidResult) as unknown as DynamicCompletionProvider,
          }),
        ],
      });
      // oxlint-disable-next-line typescript/await-thenable -- Bun async matchers must be awaited.
      await expect(resolveDynamicCompletion(cli, ['--value', ''])).rejects.toThrow('iterable of candidates');
    }

    for (const invalidValue of ['', 'nul\0value', 'line\nvalue', 'line\rvalue']) {
      const cli = command('invalid', {
        args: [
          option('value', parsers.string, {
            complete: () => [invalidValue],
          }),
        ],
      });
      // oxlint-disable-next-line typescript/await-thenable -- Bun async matchers must be awaited.
      await expect(resolveDynamicCompletion(cli, ['--value', ''])).rejects.toThrow('single-line value');
    }
  });
});
