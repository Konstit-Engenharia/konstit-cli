import {
  describe,
  expect,
  test,
} from 'bun:test';
import { parsers } from '../../src';

describe('built-in value formats', () => {
  test('parses key/value pairs at the first equals sign', () => {
    const pair = parsers.keyValue.parse('TOKEN=a=b');
    expect(pair).toEqual({ key: 'TOKEN', value: 'a=b' });
    expect(Object.isFrozen(pair)).toBe(true);
    expect(parsers.keyValue.parse('EMPTY=')).toEqual({
      key: 'EMPTY',
      value: '',
    });
    expect(() => parsers.keyValue.parse('missing')).toThrow(
      'expected KEY=VALUE with a non-empty key',
    );
    expect(() => parsers.keyValue.parse('=value')).toThrow(
      'expected KEY=VALUE with a non-empty key',
    );
  });

  test('validates schedulable Bun cron expressions', () => {
    const weekdayMorning = '30 9 * * MON-FRI';
    expect(parsers.cron.parse(weekdayMorning)).toBe(weekdayMorning);
    expect(parsers.cron.parse('@daily')).toBe('@daily');
    expect(parsers.cron.label).toBe('cron');
    expect(() => parsers.cron.parse('0 0 * * * *')).toThrow(
      'expected a schedulable Bun cron expression',
    );
    expect(() => parsers.cron.parse('0 0 30 2 *')).toThrow(
      'expected a schedulable Bun cron expression',
    );
  });

  test('validates CSS colors without normalizing their text', () => {
    for (
      const input of [
        'red',
        '#ff6600',
        'rgb(255 102 0 / 50%)',
        'hsl(24 100% 50%)',
        'lab(60% 40 60)',
        'oklch(65% 0.2 30)',
      ]
    ) {
      expect(parsers.color.parse(input)).toBe(input);
    }
    expect(parsers.color.label).toBe('color');
    for (const input of ['not-a-color', 'var(--brand)', '16711680']) {
      expect(() => parsers.color.parse(input)).toThrow(
        'expected a valid CSS color',
      );
    }
  });

  test('parses JSON with and without a type guard', () => {
    expect(parsers.json().parse('{"name":"Ada"}')).toEqual({ name: 'Ada' });
    expect(() => parsers.json().parse('{'))
      .toThrow('expected valid JSON');

    const objectWithName = parsers.json(
      (value): value is { readonly name: string; } =>
        typeof value === 'object'
        && value !== null
        && 'name' in value
        && typeof value.name === 'string',
    );
    expect(objectWithName.parse('{"name":"Grace"}')).toEqual({
      name: 'Grace',
    });
    expect(() => objectWithName.parse('{"name":1}')).toThrow(
      'JSON value has an invalid shape',
    );
  });

  test('parses enums, custom values, and bounded numbers', () => {
    const color = parsers.enum(['red', 'green']);
    expect(color.parse('green')).toBe('green');
    expect(() => color.parse('blue')).toThrow('expected one of: red, green');

    const doubled = parsers.custom('DOUBLED', (input) => Number(input) * 2, {
      completions: ['2', '4'],
      completionHint: 'file',
    });
    expect(doubled.parse('3')).toBe(6);
    expect(doubled.completions).toEqual(['2', '4']);
    expect(doubled.completionHint).toBe('file');

    const percentage = parsers.range(0, 100);
    expect(percentage.parse('12.5')).toBe(12.5);
    expect(() => percentage.parse('-1')).toThrow(
      'expected a number from 0 to 100',
    );
    expect(() => percentage.parse('101')).toThrow(
      'expected a number from 0 to 100',
    );
  });

  test('validates strings with regular expressions', () => {
    const slug = parsers.regex(/^[a-z][a-z0-9-]*$/);
    expect(slug.parse('release-1')).toBe('release-1');
    expect(slug.label).toBe('/^[a-z][a-z0-9-]*$/');
    expect(() => slug.parse('Release 1')).toThrow(
      'expected value matching /^[a-z][a-z0-9-]*$/',
    );

    const global = parsers.regex(/^value$/g);
    expect(global.parse('value')).toBe('value');
    expect(global.parse('value')).toBe('value');

    const stickyPattern = /value/y;
    stickyPattern.lastIndex = 1;
    const sticky = parsers.regex(stickyPattern);
    expect(sticky.parse('value')).toBe('value');
    expect(sticky.parse('value')).toBe('value');
    expect(() => sticky.parse(' value')).toThrow('expected value matching /value/y');
    expect(stickyPattern.lastIndex).toBe(1);

    expect(() => parsers.regex('value' as never)).toThrow(
      'A regex parser requires a RegExp',
    );
  });
});
