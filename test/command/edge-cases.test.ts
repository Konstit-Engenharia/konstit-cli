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
import { parse } from '../support/parse';

describe('argument boundaries and subcommand inference', () => {
  test('advances to the next positional after an explicit value terminator', () => {
    const cli = command('tool', {
      args: [
        positional('inputs', parsers.string, { numArgs: { min: 0, max: 3 }, valueTerminator: ';' }),
        positional('output', parsers.string),
      ],
    });
    expect(parse(cli, ['one', 'two', ';', 'result'])).toEqual({ inputs: ['one', 'two'], output: 'result' });
  });

  test('infers subcommands from aliases', () => {
    const cli = command('tool', {
      subcommands: [command('download', { aliases: ['fetch'] })],
      inferSubcommands: true,
    });
    expect(parse(cli, ['fet']).subcommand?.name).toBe('download');
  });

  test('accepts option-looking first positional values without hiding declared options', () => {
    const hyphen = command('tool', {
      args: [
        flag('debug'),
        positional('value', parsers.string, { allowHyphenValues: true }),
      ],
    });
    expect(parse(hyphen, ['--literal'])).toEqual({
      debug: false,
      value: '--literal',
    });
    expect(parse(hyphen, ['--debug', 'text'])).toEqual({
      debug: true,
      value: 'text',
    });

    const negative = command('tool', {
      args: [
        flag('one', { short: '1' }),
        positional('number', parsers.integer, { allowNegativeNumbers: true }),
      ],
    });
    expect(parse(negative, ['-20'])).toEqual({ one: false, number: -20 });
    expect(parse(negative, ['-1'])).toEqual({ one: true, number: undefined });

    const decimal = command('tool', {
      args: [
        option('offset', parsers.float, { allowNegativeNumbers: true }),
        positional('number', parsers.float, { allowNegativeNumbers: true }),
      ],
    });
    expect(parse(decimal, ['--offset', '-.5', '-.25'])).toEqual({
      offset: -0.5,
      number: -0.25,
    });

    const trailing = command('tool', {
      args: [positional('args', parsers.string, { trailingVarArg: true })],
    });
    expect(parse(trailing, ['--literal', '-x'])).toEqual({
      args: ['--literal', '-x'],
    });
  });

  test('stops option value collection for inferred subcommands', () => {
    const cli = command('tool', {
      args: [option('values', parsers.string, {
        numArgs: { min: 1, max: 3 },
      })],
      subcommands: [command('status')],
      inferSubcommands: true,
    });

    expect(parse(cli, ['--values', 'one', 'sta'])).toEqual({
      values: ['one'],
      subcommand: { name: 'status', args: {} },
    });
  });
});
