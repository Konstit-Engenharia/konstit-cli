import {
  describe,
  expect,
  test,
} from 'bun:test';
import {
  command,
  ErrorKind,
  option,
  parsers,
  positional,
} from '../../src';
import { parse } from '../support/parse';

function optionWithoutLong(short?: string) {
  let reads = 0;
  return option('value', parsers.string, {
    required: true,
    ...(short === undefined ? {} : { short }),
    get long() {
      reads += 1;
      return reads === 2 || reads === 3 ? 'temporary' : undefined;
    },
  } as never);
}

describe('argument labels and value counts', () => {
  test('shows required named options and configured value counts', () => {
    const cli = command('tool', {
      disableHelpFlag: true,
      args: [
        option('pair', parsers.string, { numArgs: 2, required: true }),
        option('requiredEquals', parsers.string, { required: true, requireEquals: true }),
        option('range', parsers.integer, { numArgs: { min: 1, max: 3 } }),
        option('equals', parsers.string, { numArgs: 2, requireEquals: true }),
        option('optionalEquals', parsers.string, { defaultMissing: 'auto' }),
      ],
    });

    expect(cli.renderUsage()).toBe(
      'tool [options] --pair <string> <string> --requiredEquals=<string>',
    );
    expect(cli.renderHelp()).toContain('  --pair <string> <string>');
    expect(cli.renderHelp()).toContain('  --requiredEquals=<string>');
    expect(cli.renderHelp()).toContain(
      '  --range <integer> [<integer>] [<integer>]',
    );
    expect(cli.renderHelp()).toContain('  --equals=<string> <string>');
    expect(cli.renderHelp()).toContain('  --optionalEquals[=<string>]');
  });

  test('renders very large value counts without expanding every label', () => {
    const cli = command('tool', {
      disableHelpFlag: true,
      args: [
        option('exact', parsers.string, {
          numArgs: 1_000_000,
          required: true,
        }),
        option('range', parsers.string, {
          numArgs: { min: 10, max: 1_000_000 },
        }),
        positional('values', parsers.string, { numArgs: { min: 10 } }),
      ],
    });

    expect(cli.renderUsage()).toBe(
      'tool [options] --exact <string>{1000000} [values]{10..}',
    );
    expect(cli.renderHelp()).toContain('  --range <string>{10..1000000}');
    expect(cli.renderHelp().length).toBeLessThan(1_000);
  });

  test('renders optional and required unbounded positional groups', () => {
    const optional = command('optional', {
      disableHelpFlag: true,
      args: [positional('values', parsers.string, { numArgs: { min: 3 } })],
    });
    expect(optional.renderUsage()).toBe(
      'optional [<values> <values> <values>...]',
    );
    expect(optional.renderHelp()).toContain(
      '  [<values> <values> <values>...]',
    );
    expect(parse(optional, [])).toEqual({ values: undefined });

    const required = command('required', {
      disableHelpFlag: true,
      args: [positional('values', parsers.string, {
        numArgs: { min: 3 },
        required: true,
      })],
    });
    expect(required.renderUsage()).toBe(
      'required <values> <values> <values>...',
    );
    expect(required.renderHelp()).toContain(
      '  <values> <values> <values>...',
    );
    expect(required.tryParse([])).toMatchObject({
      ok: false,
      error: { kind: ErrorKind.MissingRequiredArgument },
    });
  });

  test('renders short-only, fallback, zero-width, unbounded, trailing, and default values', () => {
    const shortOnly = command('short', { args: [optionWithoutLong('x')] });
    expect(shortOnly.renderUsage()).toContain('-x <string>');

    const fallback = command('fallback', { args: [optionWithoutLong()] });
    expect(fallback.renderUsage()).toContain('value <string>');

    const help = command('help-shapes', {
      args: [
        option('zero', parsers.string, { numArgs: 0 }),
        option('optional-many', parsers.string, { numArgs: { min: 0 } }),
        option('required-many', parsers.string, { numArgs: { min: 2 } }),
        option('mode', parsers.string, { default: 'safe' }),
        positional('tail', parsers.string, { trailingVarArg: true }),
      ],
    }).renderHelp();
    expect(help).toContain('--zero');
    expect(help).toContain('[<string>...]');
    expect(help).toContain('<string> <string>...');
    expect(help).toContain('[tail]...');
    expect(help).toContain('[default: safe]');
  });
});
