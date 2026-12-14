import {
  describe,
  expect,
  spyOn,
  test,
} from 'bun:test';
import {
  command,
  flag,
  option,
  parsers,
} from '../../src';
import { dynamicCompletionEnvironment } from '../../src/completion';

describe('dynamic completion output', () => {
  test('uses the default output writer through Command.run', async () => {
    const cli = command('packages', {
      args: [
        option('package', parsers.string, {
          complete: () => ['react', 'redis'],
        }),
      ],
    });
    const write = spyOn(Bun, 'write').mockResolvedValue(0);
    try {
      expect(
        await withDynamicCompletion(() =>
          cli.run({
            argv: ['--package', 're'],
          })
        ),
      ).toBe(0);
      expect(write).toHaveBeenCalledWith(Bun.stdout, '7265616374\t\n7265646973\t\n');
    } finally {
      write.mockRestore();
    }
  });

  test('writes nothing when a request has no candidates', async () => {
    let output = 'untouched';
    expect(
      await withDynamicCompletion(() =>
        command('empty').run({
          argv: ['unknown'],
          stdout: (value) => {
            output = value;
          },
        })
      ),
    ).toBe(0);
    expect(output).toBe('untouched');
  });

  test('awaits the completion writer and propagates its rejection through run', async () => {
    const cli = command('tool', { args: [flag('force')] });
    const failure = new Error('completion write failed');
    const write = () => Promise.reject(failure);
    const result = withDynamicCompletion(() => cli.run({ argv: ['--f'], stdout: write }));
    // oxlint-disable-next-line typescript/await-thenable -- Bun async matchers must be awaited.
    await expect(result).rejects.toBe(failure);
  });
});

async function withDynamicCompletion<Result>(
  callback: () => Promise<Result>,
): Promise<Result> {
  const previous = Bun.env[dynamicCompletionEnvironment];
  Bun.env[dynamicCompletionEnvironment] = '1';
  try {
    return await callback();
  } finally {
    if (previous === undefined) {
      delete Bun.env[dynamicCompletionEnvironment];
    } else {
      Bun.env[dynamicCompletionEnvironment] = previous;
    }
  }
}
