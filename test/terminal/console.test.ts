import {
  expect,
  spyOn,
  test,
} from 'bun:test';
import * as fs from 'node:fs';

import {
  colorFlag,
  command,
  type ConsoleWriters,
  type HandlerConsole,
  type SyncOutputWriter,
} from '../../src';
import { invoke } from '../../src/testing';

test('console methods finish synchronously and use independent sinks for nested handlers', async () => {
  const events: string[] = [];
  const cli = command('tool', {
    subcommands: [
      command('work', {
        handler: async (_args, context) => {
          expect(Object.isFrozen(context)).toBe(true);
          expect(Object.isFrozen(context.output)).toBe(true);
          expect(Object.isFrozen(context.style)).toBe(true);
          expect(context.output.log('one  ')).toBeUndefined();
          expect(events).toEqual(['console out one  \n']);
          context.output.info('files: %d', 2);
          context.output.debug('debug', { ready: true });
          context.output.debug();
          context.output.warn('warning', false);
          context.output.error('%s\n', 'failure');
          await context.stdout('six');
          context.output.log('seven', 7);
          await context.stderr('eight');
        },
      }),
    ],
  });
  const options = {
    color: false,
    output: {
      stdout: (text: string) => events.push(`console out ${text}`),
      stderr: (text: string) => events.push(`console err ${text}`),
    },
    stdout: async (text: string) => {
      await Promise.resolve();
      events.push(`async out ${text}`);
    },
    stderr: async (text: string) => {
      await Promise.resolve();
      events.push(`async err ${text}`);
    },
  };
  expect(await cli.runParsed(cli.parse(['work']), options)).toBe(0);
  expect(events).toEqual([
    'console out one  \n',
    'console out files: 2\n',
    'console out debug {\n  ready: true,\n}\n',
    'console out \n',
    'console err warning false\n',
    'console err failure\n\n',
    'async out six',
    'console out seven 7\n',
    'async err eight',
  ]);
  events.length = 0;
  expect(await cli.run({ ...options, argv: ['--help'] })).toBe(0);
  expect(events).toEqual([`async out ${cli.renderHelp()}`]);
});

test('console pretty-prints values with Bun.inspect and leaves text unquoted', async () => {
  const value = { files: ['a', 'b'], status: { ready: true } };
  const cli = command('tool', {
    handler: (_args, { output }) => {
      output.log(value, 'done', undefined);
      output.warn('result: %o', value, 'end');
      output.error(value);
    },
  });
  const { stdout, stderr } = await invoke(cli, []);
  const pretty = Bun.inspect(value);
  expect(stdout).toBe(`${pretty} done undefined\n`);
  expect(stderr).toBe(`result: ${pretty} end\n${pretty}\n`);
});

test('console inspection respects color flags and NO_COLOR on both streams', async () => {
  const value = { hello: 'world' };
  const cli = command('tool', {
    args: [colorFlag('color')],
    handler: (_args, { output }) => {
      output.log(value);
      output.warn('warning: %o', value);
      output.error('failure', value);
    },
  });
  const colored = await invoke(cli, ['--color'], { env: {} });
  const pretty = Bun.inspect(value, { colors: true });
  expect(colored.stdout).toBe(`${pretty}\n`);
  expect(colored.writes[1]?.chunk).toBe(`warning: ${pretty}\n`);
  expect(colored.writes[2]?.chunk).toStartWith('\x1b[38;2;220;38;38mfailure ');
  const plain = Bun.inspect(value);
  for (const result of [
    await invoke(cli, ['--no-color'], { env: {} }),
    await invoke(cli, ['--color'], { env: { NO_COLOR: '' } }),
  ]) {
    expect(result.stdout).toBe(`${plain}\n`);
    expect(result.stderr).toBe(`warning: ${plain}\nfailure ${plain}\n`);
  }
});

test('console substitutes format specifiers only in the first argument', async () => {
  const cycle: unknown[] = [];
  cycle.push(cycle);
  const cli = command('tool', {
    handler: (_args, { output }) => {
      output.log('%s %% %d %i %f %c%j %s', '%d', '2', '3px', '4.5px', 'color:red', { ok: true });
      output.log('%d %i %d %j %j', 1n, 2n, Symbol(), cycle, undefined);
      expect(() => output.log('%j', 1n)).toThrow(TypeError);
    },
  });
  expect((await invoke(cli, [])).stdout).toBe('%d % 2 3 4.5 {"ok":true} %s\n1n 2n NaN [Circular] undefined\n');
});

test('console failures throw at the call site and escape the runner when uncaught', async () => {
  const failure = new Error('sink failure');
  const write = () => {
    throw failure;
  };
  const cli = command('tool', {
    handler: (_args, { output }) => {
      expect(() => output.debug('handled')).toThrow(failure);
      output.error('unhandled');
    },
  });
  // oxlint-disable-next-line typescript/await-thenable -- Bun async matchers must be awaited.
  await expect(cli.run({ argv: [], color: false, output: { stdout: write, stderr: write } })).rejects.toBe(failure);
});

test('default console sinks finish partial byte writes on both descriptors', async () => {
  const chunks: { descriptor: number; bytes: Buffer; }[] = [];
  const write = spyOn(fs, 'writeSync').mockImplementation((...args: unknown[]) => {
    const [descriptor, bytes, offset, length,] = args as [number, Buffer, number, number];
    const count = Math.min(3, length);
    chunks.push({ descriptor, bytes: Buffer.from(bytes.subarray(offset, offset + count)) });
    return count;
  });
  try {
    const cli = command('tool', {
      handler: (_args, { output }) => {
        output.log('ação 🙂  ');
        expect(Buffer.concat(chunks.map(({ bytes }) => bytes)).toString()).toBe('ação 🙂  \n');
        output.warn('warning');
      },
    });
    expect(await cli.run({ argv: [], color: false })).toBe(0);
    expect(
      Buffer.concat(chunks.filter(({ descriptor }) => descriptor === 1).map(({ bytes }) => bytes)).toString(),
    ).toBe('ação 🙂  \n');
    expect(
      Buffer.concat(chunks.filter(({ descriptor }) => descriptor === 2).map(({ bytes }) => bytes)).toString(),
    ).toBe('warning\n');
    write.mockImplementation(() => 0);
    // oxlint-disable-next-line typescript/await-thenable -- Bun async matchers must be awaited.
    await expect(cli.run({ argv: [], color: false })).rejects.toThrow('made no progress');
    const failure = Object.assign(new Error('closed pipe'), { code: 'EPIPE' });
    write.mockImplementation(() => {
      throw failure;
    });
    // oxlint-disable-next-line typescript/await-thenable -- Bun async matchers must be awaited.
    await expect(cli.run({ argv: [], color: false })).rejects.toBe(failure);
  } finally {
    write.mockRestore();
  }
});

export function _checkConsoleWriterTypes() {
  const chunks: string[] = [];
  const writer: SyncOutputWriter = (text) => chunks.push(text);
  const writers: ConsoleWriters = { stdout: writer, stderr: () => {} };
  // @ts-expect-error synchronous sinks reject promises
  (async (_text: string) => {}) satisfies SyncOutputWriter;
  void command('tool', {
    handler: async (_args, context) => {
      const output: HandlerConsole = context.output;
      // biome-ignore lint/suspicious/noConfusingVoidType: Assert the public synchronous return type.
      output.log('line') satisfies void;
      const written: Promise<void> = context.stdout('chunk');
      await written;
    },
  }).run({ output: writers });
}
