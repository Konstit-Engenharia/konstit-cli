import {
  describe,
  expect,
  test,
} from 'bun:test';

import {
  command,
  count,
  DisplayKind,
  ErrorKind,
  flag,
  option,
  parsers,
} from '../../src';
import { parse } from '../support/parse';

describe('environment values and CLI precedence', () => {
  test('uses flag environment presence and parses count environment values', () => {
    const originalFlag = Bun.env['KONSTIT_CLI_TEST_FLAG'];
    const originalNegatedFlag = Bun.env['KONSTIT_CLI_TEST_NEGATED_FLAG'];
    const originalCount = Bun.env['KONSTIT_CLI_TEST_COUNT'];
    Bun.env['KONSTIT_CLI_TEST_FLAG'] = '';
    Bun.env['KONSTIT_CLI_TEST_NEGATED_FLAG'] = 'not-a-boolean';
    Bun.env['KONSTIT_CLI_TEST_COUNT'] = '3';
    try {
      const cli = command('tool', {
        args: [
          flag('enabled', { env: 'KONSTIT_CLI_TEST_FLAG' }),
          flag('color', {
            long: 'no-color',
            negated: true,
            env: 'KONSTIT_CLI_TEST_NEGATED_FLAG',
          }),
          count('verbose', {
            short: 'v',
            env: 'KONSTIT_CLI_TEST_COUNT',
          }),
        ],
      });
      expect(parse(cli, [])).toEqual({
        enabled: true,
        color: false,
        verbose: 3,
      });
      expect(parse(cli, ['--enabled', '--no-color', '-v'])).toEqual({
        enabled: true,
        color: false,
        verbose: 1,
      });

      delete Bun.env['KONSTIT_CLI_TEST_FLAG'];
      delete Bun.env['KONSTIT_CLI_TEST_NEGATED_FLAG'];
      expect(parse(cli, [])).toEqual({
        enabled: false,
        color: true,
        verbose: 3,
      });

      Bun.env['KONSTIT_CLI_TEST_COUNT'] = '-3';
      const negativeCount = cli.tryParse([]);
      expect(negativeCount).toMatchObject({
        ok: false,
        error: { kind: ErrorKind.InvalidValue },
      });
      if (!negativeCount.ok) {
        expect(negativeCount.error.message).toContain('env:KONSTIT_CLI_TEST_COUNT');
        expect(negativeCount.error.message).not.toContain('-3');
        expect(negativeCount.error.output).not.toContain('-3');
      }
      expect(parse(cli, ['-v']).verbose).toBe(1);
    } finally {
      if (originalFlag === undefined) {
        delete Bun.env['KONSTIT_CLI_TEST_FLAG'];
      } else {
        Bun.env['KONSTIT_CLI_TEST_FLAG'] = originalFlag;
      }
      if (originalNegatedFlag === undefined) {
        delete Bun.env['KONSTIT_CLI_TEST_NEGATED_FLAG'];
      } else {
        Bun.env['KONSTIT_CLI_TEST_NEGATED_FLAG'] = originalNegatedFlag;
      }
      if (originalCount === undefined) {
        delete Bun.env['KONSTIT_CLI_TEST_COUNT'];
      } else {
        Bun.env['KONSTIT_CLI_TEST_COUNT'] = originalCount;
      }
    }
  });

  test('parses delimited environment values with configured arity', () => {
    const names = {
      pair: 'KONSTIT_CLI_TEST_ENV_PAIR',
      scalar: 'KONSTIT_CLI_TEST_ENV_SCALAR',
    } as const;
    const previousPair = Bun.env[names.pair];
    const previousScalar = Bun.env[names.scalar];
    Bun.env[names.pair] = '10,20';
    Bun.env[names.scalar] = 'left,right';
    try {
      const pairCli = command('tool', {
        args: [
          option('pair', parsers.integer, {
            numArgs: 2,
            valueDelimiter: ',',
            env: names.pair,
            required: true,
          }),
        ],
      });
      expect(parse(pairCli, []).pair).toEqual([10, 20]);

      const scalarCli = command('tool', {
        args: [
          option('value', parsers.string, {
            valueDelimiter: ',',
            env: names.scalar,
          }),
        ],
      });
      expect(scalarCli.tryParse([])).toMatchObject({
        ok: false,
        error: { kind: ErrorKind.TooManyValues },
      });
    } finally {
      if (previousPair === undefined) {
        delete Bun.env[names.pair];
      } else {
        Bun.env[names.pair] = previousPair;
      }
      if (previousScalar === undefined) {
        delete Bun.env[names.scalar];
      } else {
        Bun.env[names.scalar] = previousScalar;
      }
    }
  });

  test('does not parse invalid environment fallbacks for control output or CLI values', () => {
    const name = 'KONSTIT_CLI_TEST_INVALID_ENV';
    const previous = Bun.env[name];
    const secret = 'secret-environment-value';
    Bun.env[name] = secret;
    try {
      const secretAwareInteger = parsers.custom('INTEGER', (input) => {
        if (!/^\d+$/.test(input)) {
          throw new Error(`rejected ${input}`);
        }
        return Number(input);
      });
      const cli = command('tool', {
        version: '1.0.0',
        args: [option('port', secretAwareInteger, { env: name })],
      });
      expect(cli.tryParse(['--help'])).toMatchObject({
        ok: true,
        type: 'display',
        kind: DisplayKind.Help,
      });
      expect(cli.tryParse(['--version'])).toMatchObject({
        ok: true,
        type: 'display',
        kind: DisplayKind.Version,
      });
      expect(parse(cli, ['--port', '42']).port).toBe(42);
      const invalidEnvironment = cli.tryParse([]);
      expect(invalidEnvironment).toMatchObject({
        ok: false,
        error: { kind: ErrorKind.InvalidValue },
      });
      if (!invalidEnvironment.ok) {
        expect(invalidEnvironment.error.message).toContain(`env:${name}`);
        expect(invalidEnvironment.error.message).not.toContain(secret);
        expect(invalidEnvironment.error.output).not.toContain(secret);
      }

      const invalidCli = cli.tryParse(['--port', 'also-invalid']);
      if (!invalidCli.ok) {
        expect(invalidCli.error.message).toContain('also-invalid');
      }
    } finally {
      if (previous === undefined) {
        delete Bun.env[name];
      } else {
        Bun.env[name] = previous;
      }
    }
  });

  test('does not parse an environment fallback suppressed by a CLI override', () => {
    const names = {
      source: 'KONSTIT_CLI_TEST_OVERRIDE_SOURCE',
      target: 'KONSTIT_CLI_TEST_OVERRIDE_TARGET',
    } as const;
    const previousSource = Bun.env[names.source];
    const previousTarget = Bun.env[names.target];
    Bun.env[names.source] = 'true';
    Bun.env[names.target] = 'secret-environment-value';
    try {
      const cli = command('tool', {
        args: [option('port', parsers.integer, { env: names.target }), flag('offline', { env: names.source })],
        overrides: [['offline', 'port']],
      });

      expect(parse(cli, ['--offline'])).toEqual({
        port: undefined,
        offline: true,
      });
      expect(parse(cli, ['--port', '42'])).toEqual({
        port: 42,
        offline: true,
      });
      expect(cli.tryParse([])).toMatchObject({
        ok: false,
        error: { kind: ErrorKind.InvalidValue },
      });
    } finally {
      if (previousSource === undefined) {
        delete Bun.env[names.source];
      } else {
        Bun.env[names.source] = previousSource;
      }
      if (previousTarget === undefined) {
        delete Bun.env[names.target];
      } else {
        Bun.env[names.target] = previousTarget;
      }
    }
  });
});
