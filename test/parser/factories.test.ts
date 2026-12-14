import {
  describe,
  expect,
  test,
} from 'bun:test';
import { parsers } from '../../src';

describe('parser construction and metadata', () => {
  test('rejects invalid range definitions', () => {
    expect(() => parsers.range(Number.NaN, 1)).toThrow(RangeError);
    expect(() => parsers.range(0, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => parsers.range(2, 1)).toThrow(
      'A parser range must have finite, ascending bounds',
    );
  });

  test('validates parser factory inputs at construction', () => {
    expect(() => parsers.enum([] as never)).toThrow(
      'non-empty array of strings',
    );
    expect(() => parsers.enum(['ok', 1] as never)).toThrow(
      'non-empty array of strings',
    );
    const sparseValues: string[] = [];
    sparseValues.length = 1;
    expect(() => parsers.enum(sparseValues as never)).toThrow(
      'non-empty array of strings',
    );
    expect(() => parsers.custom('VALUE', (input) => input, { completions: sparseValues }))
      .toThrow('Value parser completions must be an array of strings');
    expect(() => parsers.json(1 as never)).toThrow(
      'JSON parser guard must be a function',
    );
    expect(() => parsers.custom(1 as never, (input) => input)).toThrow(
      'value parser label must be a string',
    );
    expect(() => parsers.custom('VALUE', 1 as never)).toThrow(
      'value parser parse field must be a function',
    );
    expect(() => parsers.custom('VALUE', (input) => input, null as never)).toThrow(
      'Value parser options must be an object',
    );
    expect(() =>
      parsers.custom('VALUE', (input) => input, {
        completions: [1],
      } as never)
    ).toThrow('Value parser completions must be an array of strings');
    expect(() =>
      parsers.custom('VALUE', (input) => input, {
        completionHint: 'socket',
      } as never)
    ).toThrow('completion hint must be \'file\' or \'directory\'');
    expect(() => parsers.map({ label: 1, parse: () => 'value' } as never, () => 'value'))
      .toThrow('value parser label must be a string');
    expect(() => parsers.map({ label: 'VALUE', parse: 1 } as never, () => 'value'))
      .toThrow('value parser parse field must be a function');
    expect(() => parsers.map(null as never, () => 'value')).toThrow(
      'A value parser must be an object',
    );
    expect(() => parsers.map(parsers.string, null as never)).toThrow(
      'map parser transform must be a function',
    );
    expect(() => parsers.refine(parsers.string, null as never)).toThrow(
      'refine parser predicate must be a function',
    );
    expect(() => parsers.refine(parsers.string, () => true, 1 as never)).toThrow(
      'refine parser message must be a string',
    );
    expect(() => parsers.range(0, 1, 1 as never)).toThrow(
      'Range parser options must be an object',
    );
    expect(() => parsers.range(0, 1, { integer: 1 } as never)).toThrow(
      'Range parser option \'integer\' must be a boolean',
    );
  });

  test('creates immutable parser metadata', () => {
    const parser = parsers.custom('CHOICE', (input) => input.length, {
      completions: ['short', 'long'],
      completionHint: 'directory',
    });
    expect(parser.parse('value')).toBe(5);
    expect(parser).toMatchObject({
      label: 'CHOICE',
      completions: ['short', 'long'],
      completionHint: 'directory',
    });
    expect(Object.isFrozen(parser)).toBe(true);
    expect(Object.isFrozen(parser.completions)).toBe(true);
  });
});
