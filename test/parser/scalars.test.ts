import {
  describe,
  expect,
  test,
} from 'bun:test';
import { parsers } from '../../src';

describe('scalar values and units', () => {
  test('parses every supported scalar form', () => {
    expect(parsers.string.parse('text')).toBe('text');
    expect(parsers.integer.parse('+42')).toBe(42);
    expect(parsers.float.parse('1.5')).toBe(1.5);
    expect(parsers.bigint.parse('9007199254740993')).toBe(9007199254740993n);

    for (const input of ['1', 'true', 'yes', 'on']) {
      expect(parsers.boolean.parse(input)).toBe(true);
    }
    for (const input of ['0', 'false', 'no', 'off']) {
      expect(parsers.boolean.parse(input)).toBe(false);
    }

    expect(parsers.url.parse('https://example.com/path').hostname).toBe(
      'example.com',
    );
    expect(parsers.date.parse('2026-08-23').toISOString()).toBe(
      '2026-08-23T00:00:00.000Z',
    );
  });

  test('reports invalid scalar values', () => {
    expect(() => parsers.integer.parse('4.2')).toThrow('expected an integer');
    expect(() => parsers.integer.parse('9007199254740992')).toThrow(
      'integer is outside the safe range',
    );
    expect(() => parsers.float.parse('   ')).toThrow('expected a number');
    expect(() => parsers.float.parse('Infinity')).toThrow(
      'expected a finite number',
    );
    expect(() => parsers.bigint.parse('1.5')).toThrow('expected an integer');
    for (const input of ['', '   ', '0x10', '1e3']) {
      expect(() => parsers.bigint.parse(input)).toThrow('expected an integer');
    }
    expect(() => parsers.boolean.parse('sometimes')).toThrow(
      'expected true or false',
    );
    expect(() => parsers.url.parse('not a URL')).toThrow(
      'expected a valid URL',
    );
    expect(() => parsers.date.parse('not a date')).toThrow(
      'expected a valid date',
    );
  });

  test('parses durations as integer milliseconds', () => {
    expect(parsers.duration.parse('500')).toBe(500);
    expect(parsers.duration.parse('0')).toBe(0);
    expect(parsers.duration.parse('500.0')).toBe(500);
    expect(parsers.duration.parse('9007199254740991')).toBe(Number.MAX_SAFE_INTEGER);
    expect(parsers.duration.parse('500ms')).toBe(500);
    expect(parsers.duration.parse('1.001s')).toBe(1_001);
    expect(parsers.duration.parse('1.5m')).toBe(90_000);
    expect(parsers.duration.parse('2h')).toBe(7_200_000);
    expect(parsers.duration.parse('1d')).toBe(86_400_000);

    for (
      const input of [
        '',
        '500 ',
        '-1',
        '1e3',
        '0.5',
        '9007199254740992',
        '-1s',
        '1 s',
        '1w',
        '1toString',
        '1constructor',
        '1valueOf',
        '0.5ms',
        '9007199254740992ms',
      ]
    ) {
      expect(() => parsers.duration.parse(input)).toThrow(
        'expected a duration',
      );
    }
  });

  test('parses unitless, SI, and IEC byte sizes as integer bytes', () => {
    for (const input of ['0', '1', '512', '000512', '512.0', '9007199254740991']) {
      expect(parsers.byteSize.parse(input)).toBe(Number(input));
      expect(parsers.byteSize.parse(input)).toBe(parsers.byteSize.parse(`${input}B`));
    }
    expect(parsers.byteSize.parse('512B')).toBe(512);
    expect(parsers.byteSize.parse('1.5KB')).toBe(1_500);
    expect(parsers.byteSize.parse('2MB')).toBe(2_000_000);
    expect(parsers.byteSize.parse('4MiB')).toBe(4_194_304);
    expect(parsers.byteSize.parse('1TiB')).toBe(1_099_511_627_776);

    for (
      const input of [
        '',
        ' ',
        ' 512',
        '512 ',
        '-1',
        '+1',
        '1e3',
        '0x200',
        '0.5',
        '9007199254740991.1',
        '9007199254740992',
        '-1KB',
        '1 KB',
        '1kb',
        '1toString',
        '1constructor',
        '1valueOf',
        '0.5B',
        '9007199254740992B',
      ]
    ) {
      expect(() => parsers.byteSize.parse(input)).toThrow(
        'expected a byte size',
      );
    }
  });
});
