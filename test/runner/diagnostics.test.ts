import {
  expect,
  test,
} from 'bun:test';

import {
  command,
  CommandFailure,
  option,
  parsers,
} from '../../src';
import { invoke } from '../../src/testing';

test('locates a nested failure by occurrence, side, item and original argv token', async () => {
  const transform = parsers.pair(parsers.list(parsers.integer), parsers.list(parsers.enum(['trim', 'upper'])));
  const cli = command('tool', {
    subcommands: [command('lines', { args: [option('transform', transform, { repeatable: true })] })],
  });
  const argv = ['lines', '--transform', '0=trim', '--transform', '1,2=upper,erro'];
  const text = await invoke(cli, argv);
  expect(text.stderr).toContain('expected one of: trim, upper (occurrence 2, value, item 2)');
  const writes: string[] = [];
  expect(
    await cli.run({
      argv,
      diagnostics: 'json',
      formatParseError() {
        throw new Error('text only');
      },
      stderr: (chunk) => writes.push(chunk),
    }),
  ).toBe(2);
  expect(writes).toHaveLength(1);
  expect(JSON.parse(writes.join(''))).toMatchObject({
    commandPath: ['tool', 'lines'],
    argumentName: 'transform',
    tokenIndex: 4,
    occurrence: 2,
    valuePath: ['value', 2],
  });
  const multi = command('multi', {
    args: [option('ids', parsers.list(parsers.integer), { repeatable: true, numArgs: 2 })],
  });
  expect(multi.tryParse(['--ids', '1', '2', '--ids', '3', '4,x'])).toMatchObject({
    error: { tokenIndex: 5, occurrence: 2, valuePath: [2] },
  });
});

test('keeps an oversized rejected value out of text and JSON while reporting the first excess item', async () => {
  const ids = parsers.list(parsers.integer, { maxItems: 1 });
  const cli = command('select', { args: [option('ids', ids)] });
  const argv = ['--ids', `1,${'2,'.repeat(50_000)}`];
  const message = 'invalid value for \'--ids\': expected at most 1 item (item 2)';
  const failure = await invoke(cli, argv);
  expect(failure.stderr).toContain(message);
  expect(failure.stderr.length).toBeLessThan(512);
  const json = await invoke(cli, argv, { diagnostics: 'json' });
  expect(JSON.parse(json.stderr)).toMatchObject({ message, valuePath: [2], tokenIndex: 1 });
});

test('locates whole-value refinements without inventing a path inside the value', async () => {
  const ids = parsers.refine(
    parsers.list(parsers.integer),
    (items) => new Set(items).size === items.length,
    'duplicate index',
  );
  const cli = command('select', { args: [option('ids', ids, { repeatable: true, short: 'i' })] });
  const argv = ['--ids', '1', '-i2,2'];
  const result = await invoke(cli, argv, { diagnostics: 'json' });
  expect(JSON.parse(result.stderr)).toMatchObject({ occurrence: 2, tokenIndex: 2, argumentName: 'ids' });
  expect(result.stderr).not.toContain('valuePath');
  expect((await invoke(cli, argv)).stderr).toContain('duplicate index (occurrence 2)');
});

test('redacts nested values and causes before text formatting and JSON serialization', async () => {
  const parser = parsers.pair(
    parsers.string,
    parsers.list(
      parsers.custom('secret', (input) => {
        throw new Error(`rejected ${input}`, { cause: 'private' });
      }),
    ),
  );
  const cli = command('tool', {
    args: [option('token', parser, { sensitive: true, repeatable: true }), option('source', parser, { env: 'SOURCE' })],
  });
  const secret = 'key=private';
  for (const result of [
    cli.tryParse(['--token', secret]),
    cli.tryParse([], { env: { SOURCE: secret } }),
    cli.tryParse([], { config: { values: { source: secret } }, env: {} }),
  ]) {
    for (const diagnostics of ['text', 'json'] as const) {
      const writes: string[] = [];
      expect(
        await cli.runParsed(result, {
          diagnostics,
          formatParseError(error) {
            expect(error.valuePath).toBeUndefined();
            expect(error.occurrence).toBeUndefined();
            expect(error.cause).toBeUndefined();
            expect(error.suggestions).toEqual([]);
            return error.message;
          },
          stderr: (chunk) => writes.push(chunk),
        }),
      ).toBe(2);
      expect(writes).toHaveLength(1);
      expect(writes[0]).toContain('invalid value for');
      expect(writes[0]).not.toMatch(/private|rejected|valuePath|occurrence/);
    }
  }
});

test('exposes the caller signal to handlers and supports cooperative cancellation', async () => {
  const controller = new AbortController();
  const seen: AbortSignal[] = [];
  const cli = command('work', {
    handler: async (_args, context) => {
      seen.push(context.signal);
      controller.abort();
      await Promise.resolve();
      return context.signal.aborted ? 7 : 0;
    },
  });

  expect(await invoke(cli, [], { signal: controller.signal })).toMatchObject({ exitCode: 7 });
  expect(seen).toEqual([controller.signal]);
});

test('keeps an already aborted signal available for a handler to inspect', async () => {
  const controller = new AbortController();
  controller.abort();
  let aborted = false;
  const cli = command('work', {
    handler: (_args, context) => {
      aborted = context.signal.aborted;
    },
  });

  expect(await cli.run({ argv: [], signal: controller.signal, stdout: () => {} })).toBe(0);
  expect(aborted).toBe(true);
});

test('runParsed uses the supplied signal and preserves redaction in JSON diagnostics', async () => {
  const controller = new AbortController();
  const cli = command('tool', {
    args: [option('token', parsers.integer, { sensitive: true })],
    handler: (_args, { signal }) => {
      expect(signal).toBe(controller.signal);
    },
  });
  expect(await cli.runParsed(cli.parse([]), { signal: controller.signal })).toBe(0);

  const errors: string[] = [];
  const failure = cli.tryParse(['--token', 'secret']);
  const code = await cli.runParsed(failure, {
    color: true,
    diagnostics: 'json',
    stderr: (chunk) => errors.push(chunk),
  });
  expect(code).toBe(2);
  expect(errors).toHaveLength(1);
  expect(errors[0]).not.toContain('secret');
  expect(JSON.parse(errors.join(''))).toMatchObject({
    type: 'parse-error',
    kind: 'invalid-value',
    argumentName: 'token',
    tokenIndex: 1,
  });
});

test('serializes parser failures as one JSON diagnostic', async () => {
  const cli = command('tool', {
    args: [option('port', parsers.integer)],
  });
  const result = await invoke(cli, ['--unknown'], { diagnostics: 'json' });
  const diagnostic = JSON.parse(result.stderr) as Record<string, unknown>;

  expect(result.exitCode).toBe(2);
  expect(diagnostic).toMatchObject({
    type: 'parse-error',
    kind: 'unknown-argument',
    exitCode: 2,
    commandPath: ['tool'],
  });
  expect(typeof diagnostic['message']).toBe('string');

  const stderr: string[] = [];
  expect(
    await cli.run({
      argv: ['--unknown'],
      diagnostics: 'json',
      parseErrorExitCode: 17,
      stdout: () => {},
      stderr: (chunk) => stderr.push(chunk),
    }),
  ).toBe(17);
  expect(JSON.parse(stderr.join(''))).toMatchObject({ exitCode: 17 });
});

test('serializes warnings and expected command failures as JSON diagnostics', async () => {
  const cli = command('tool', {
    deprecated: 'Use another command.',
    args: [option('port', parsers.integer, { deprecated: 'Use --listen.' })],
    handler: () => {
      throw new CommandFailure('Cannot connect.', 9);
    },
  });
  const result = await invoke(cli, ['--port', '80'], { diagnostics: 'json' });
  const diagnostics = result.stderr
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

  expect(result.exitCode).toBe(9);
  expect(diagnostics).toHaveLength(3);
  expect(diagnostics[0]).toMatchObject({ type: 'warning', target: 'command', name: 'tool' });
  expect(diagnostics[1]).toMatchObject({ type: 'warning', target: 'argument', name: 'port' });
  expect(diagnostics[2]).toMatchObject({
    type: 'command-failure',
    message: 'Cannot connect.',
    exitCode: 9,
    commandPath: ['tool'],
  });
});

test('onWarning suppresses JSON warning output while retaining the callback', async () => {
  const warnings: string[] = [];
  const cli = command('tool', {
    deprecated: 'Use another command.',
    handler: () => 0,
  });
  expect(
    await cli.run({
      argv: [],
      diagnostics: 'json',
      stdout: () => {},
      onWarning: (warning) => warnings.push(warning.message),
    }),
  ).toBe(0);
  expect(warnings).toEqual(['Use another command.']);
});
