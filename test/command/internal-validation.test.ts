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
  type HandledCommand,
} from '../../src';
import { getArgumentDefinition } from '../../src/argument';
import { getCommandDefinition } from '../../src/command';
import { validateArgument } from '../../src/command/validation/definition';

const runtimeCommand = command as unknown as (
  name: unknown,
  options?: unknown,
) => HandledCommand;

function changingOption(
  key: string,
  valid: unknown,
  invalid: unknown,
  invalidRead: number,
): object {
  let reads = 0;
  const options: Record<string, unknown> = {
    args: [flag('one'), flag('two')],
  };
  Object.defineProperty(options, key, {
    enumerable: true,
    get() {
      reads += 1;
      return reads === invalidRead ? invalid : valid;
    },
  });
  return options;
}

describe('runtime guards for command definitions', () => {
  test('validates every widened command configuration shape', () => {
    const one = flag('one');
    const two = flag('two');
    const args = [one, two];
    const cases: readonly [unknown, string][] = [
      [null, 'Command configuration must be an object'],
      [{ unsupported: true }, 'unsupported field \'unsupported\''],
      [{ version: 1 }, 'option \'version\' must be a string'],
      [{ inferSubcommands: 'yes' }, 'option \'inferSubcommands\' must be a boolean'],
      [{ aliases: {} }, 'option \'aliases\' must be an array'],
      [{ exclusive: [] }, 'must contain at least 1 value'],
      [{ aliases: [1] }, 'must contain only argument names'],
      [{ requires: [['one']] }, 'must contain exactly 2 values'],
      [{ requires: [[1, 'one']] }, 'entries must contain argument names'],
      [{ requiresIf: [[1, true, 'one']] }, 'entries must contain argument names'],
      [{ requiresValue: [['one', 'two']] }, 'must contain exactly 3 values'],
      [{ requiresValue: [['one', false, 'value']] }, 'entries must contain argument names'],
      [{ args, requiresValue: [['one', 'unknown', true]] }, 'references unknown argument \'unknown\''],
      [{ args, requiresValue: [['one', 'one', true]] }, 'cannot target its source argument \'one\''],
      [{ requiredIfAny: [{ conditions: [], target: 'two' }] }, 'must contain a condition'],
      [{ requiredIfAny: [{ conditions: [[1, true]], target: 'two' }] }, 'must start with an argument name'],
      [{ requiredIfAny: [{ conditions: [['one', true]], target: 1 }] }, 'target must be an argument name'],
      [{ requiredUnlessPresent: [{ alternatives: ['one'], target: 1 }] }, 'target must be an argument name'],
      [{ groups: [{ name: 1, members: ['one'] }] }, 'group name must be a string'],
      [{ groups: [{ name: 'group', members: ['one'], required: 'yes' }] }, 'required must be a boolean'],
      [{ groups: [{ name: 'group', members: ['one'], multiple: 'yes' }] }, 'multiple must be a boolean'],
      [{ handler: true }, 'option \'handler\' must be a function'],
      [{ args, requires: [['one', 'one']] }, 'cannot target its source argument \'one\''],
      [{ args, conflicts: [['one', 'two', 'two']] }, 'cannot contain duplicate arguments'],
    ];

    for (const [options, message,] of cases) {
      expect(() => runtimeCommand('tool', options)).toThrow(message);
    }
    expect(() => runtimeCommand('invalid name')).toThrow('Invalid command name');
  });

  test('rejects malformed conditional value count rules at definition time', () => {
    const args = [flag('one'), option('input', parsers.string, { repeatable: true }), option('scalar')];
    const cases = [
      [['one', true], 'must contain 3 or 4 values'],
      [['one', true, 'input', undefined], 'value count must be an object'],
      [['one', true, 'input', { length: 2 }], 'unsupported field \'length\''],
      [['one', true, 'input', {}], 'must specify exactValues, minValues, or maxValues'],
      [['one', true, 'input', { exactValues: '2' }], '\'exactValues\' must be a non-negative safe integer'],
      [['one', true, 'input', { minValues: -1 }], '\'minValues\' must be a non-negative safe integer'],
      [['one', true, 'input', { maxValues: 1.5 }], '\'maxValues\' must be a non-negative safe integer'],
      [['one', true, 'input', { exactValues: 2, minValues: 1 }], 'cannot combine exactValues with minValues or maxValues'],
      [['one', true, 'input', { minValues: 3, maxValues: 2 }], 'minValues cannot exceed maxValues'],
      [['one', true, 'scalar', { exactValues: 2 }], 'target \'scalar\' must be a repeatable option'],
    ] as const;

    for (const [rule, message,] of cases) {
      expect(() => runtimeCommand('tool', { args, requiresIf: [rule] })).toThrow(message);
    }
  });

  test('retains defensive relation checks when option getters change', () => {
    expect(() =>
      runtimeCommand(
        'tool',
        changingOption(
          'requiredUnlessPresent',
          [{ alternatives: ['one'], target: 'two' }],
          [{ alternatives: ['one', 'one'], target: 'two' }],
          4,
        ),
      )
    ).toThrow('required-unless list cannot contain duplicate arguments');

    expect(() =>
      runtimeCommand(
        'tool',
        changingOption(
          'requiredUnlessAll',
          [{ alternatives: ['one'], target: 'two' }],
          [{ alternatives: ['one', 'one'], target: 'two' }],
          4,
        ),
      )
    ).toThrow('required-unless-all list cannot contain duplicate arguments');

    expect(() =>
      runtimeCommand(
        'tool',
        changingOption(
          'conflicts',
          [['one', 'two']],
          [['one', 'two', 'two']],
          4,
        ),
      )
    ).toThrow('conflict list cannot contain duplicate arguments');

    expect(() =>
      runtimeCommand(
        'tool',
        changingOption(
          'exclusive',
          ['one'],
          ['one', 'one'],
          7,
        ),
      )
    ).toThrow('exclusive argument cannot be registered more than once');

    expect(() =>
      runtimeCommand(
        'tool',
        changingOption(
          'groups',
          [{ name: 'group', members: ['one'] }],
          [{ name: 'group', members: [] }],
          4,
        ),
      )
    ).toThrow('group \'group\' must contain a member');

    expect(() =>
      runtimeCommand(
        'tool',
        changingOption(
          'groups',
          [{ name: 'group', members: ['one'] }],
          [{ name: 'group', members: ['one', 'one'] }],
          4,
        ),
      )
    ).toThrow('group \'group\' has duplicate members');
  });

  test('rejects a group name that changes before its relation is applied', () => {
    let groupReads = 0;
    const shiftingGroup = {
      get name() {
        groupReads += 1;
        return groupReads === 1 ? 'known' : 'missing';
      },
      members: ['one'],
      requires: ['two'],
    };
    expect(() =>
      runtimeCommand(
        'tool',
        changingOption(
          'groups',
          [{ name: 'known', members: ['one'] }],
          [shiftingGroup],
          4,
        ),
      )
    ).toThrow('Unknown argument group: missing');
  });

  test('rejects named trailing arguments created through a widened option proxy', () => {
    let descriptorReads = 0;
    const widened = new Proxy(
      { trailingVarArg: true },
      {
        getOwnPropertyDescriptor(target, property) {
          if (property === 'trailingVarArg') {
            descriptorReads += 1;
            if (descriptorReads === 3) {
              return undefined;
            }
          }
          return Reflect.getOwnPropertyDescriptor(target, property);
        },
      },
    );
    const trailing = option('trailing', parsers.string, widened as never);
    expect(() => command('tool', { args: [trailing] }))
      .toThrow('Named argument \'trailing\' cannot be trailing');
  });

  test('retains the internal guard against option names on positionals', () => {
    const definition = getCommandDefinition(command('tool'));
    const invalid = {
      ...getArgumentDefinition(positional('value', parsers.string)),
      short: 'v',
    };
    expect(() => validateArgument(definition, invalid))
      .toThrow('Positional \'value\' cannot have option names');

    const invalidGlobal = {
      ...getArgumentDefinition(positional('global', parsers.string)),
      global: true,
    };
    expect(() => validateArgument(definition, invalidGlobal))
      .toThrow('Positional \'global\' cannot be global');
  });
});
