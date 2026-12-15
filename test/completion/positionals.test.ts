import {
  describe,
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
import {
  resolveDynamicCompletion,
  type DynamicCompletionContext,
} from '../../src/completion/dynamic';

describe('positional and trailing value completion', () => {
  test('returns a positional file hint alongside command candidates', async () => {
    const cli = command('tool', {
      args: [positional('input', parsers.string, { valueHint: 'file' })],
      subcommands: [command('run')],
    });
    const result = await resolveDynamicCompletion(cli, ['']);
    expect(result.valueHint).toBe('file');
    expect(result.argument?.name).toBe('input');
    expect(result.candidates).toContainEqual({ value: 'run' });
  });

  test('scans positional terminators, delimiters, and trailing values', async () => {
    let context: DynamicCompletionContext | undefined;
    const cli = command('positionals', {
      args: [
        positional('pair', parsers.string, {
          numArgs: 2,
          valueDelimiter: ',',
        }),
        positional('skip', parsers.string, { valueTerminator: ';' }),
        positional('rest', parsers.string, {
          trailingVarArg: true,
          complete: (received) => {
            context = received;
            return ['next'];
          },
        }),
      ],
    });

    const result = await resolveDynamicCompletion(cli, ['left,right', ';', 'tail', '--literal', 'n']);
    expect(result.argument?.name).toBe('rest');
    expect(result.candidates.map(({ value }) => value)).toEqual(['next']);
    expect(context?.values).toMatchObject({
      pair: ['left', 'right'],
      rest: ['tail', '--literal'],
    });

    const noPositional = await resolveDynamicCompletion(command('empty'), ['unused', '']);
    expect(noPositional.commandPath).toEqual(['empty']);
  });

  test('completes the first literal trailing value before known flags and options', async () => {
    let context: DynamicCompletionContext | undefined;
    const cli = command('wrap', {
      args: [
        flag('verbose', { short: 'v' }),
        option('config'),
        positional('program'),
        positional('args', parsers.string, {
          trailingVarArg: true,
          literal: true,
          complete: (received) => {
            context = received;
            return ['--config=delegate', '--version'];
          },
        }),
      ],
    });
    const first = await resolveDynamicCompletion(cli, ['node', '--config=']);
    expect(first.argument?.name).toBe('args');
    expect(first.candidates.map(({ value }) => value)).toEqual(['--config=delegate']);

    await resolveDynamicCompletion(cli, ['-v', 'node', '--config', '--', '--v']);
    expect(context?.values).toMatchObject({ verbose: true, program: 'node', args: ['--config', '--'] });
  });

  test('passes completed words of a joined trailing positional to the provider as one value', async () => {
    let context: DynamicCompletionContext | undefined;
    const cli = command('wrap', {
      args: [
        positional('program'),
        positional('path', parsers.path({ kind: 'file' }), {
          trailingVarArg: true,
          literal: true,
          joinWith: ' ',
          valueDelimiter: ',',
          complete: (received) => {
            context = received;
            return ['new,file.txt'];
          },
        }),
      ],
    });
    const result = await resolveDynamicCompletion(cli, ['read', 'My', 'Documents', 'new,']);
    expect(context?.rawValues['path']).toEqual(['My Documents']);
    expect(context?.values['path']).toEqual(['My Documents']);
    expect(result.candidates).toEqual([{ value: 'new,file.txt' }]);
  });

  test('supplies scalar joined output to completion providers', async () => {
    let context: DynamicCompletionContext | undefined;
    const cli = command('wrap', {
      args: [
        positional('path', parsers.path({ kind: 'file' }), {
          trailingVarArg: true,
          literal: true,
          joinWith: ' ',
          output: 'scalar',
          valueDelimiter: ',',
          env: 'TEST_SCALAR_PATH_COMPLETION',
          complete: (received) => {
            context = received;
            return [];
          },
        }),
      ],
    });
    await resolveDynamicCompletion(cli, ['My', 'Documents/a.txt', '']);
    expect(context?.values['path']).toBe('My Documents/a.txt');
    await resolveDynamicCompletion(cli, [''], { env: { TEST_SCALAR_PATH_COMPLETION: 'one.txt,two.txt' } });
    expect(context?.values['path']).toBeUndefined();
  });
});
