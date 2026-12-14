import {
  getArgumentDefinition,
  type ArgumentCardinality,
  type ArgumentKind,
  type ArgumentType,
} from '../argument/index.js';
import type { ParseOptions } from '../configuration/shape.js';
import { renderHelp } from '../help/render.js';
import { renderUsageText } from '../help/usage.js';
import type {
  ParseOutcome,
  ParseResult,
} from '../result/error.js';
import { handlerColorEnabled } from '../terminal/color.js';
import { readEnv } from './environment.js';
import {
  parseConfigured,
  tryParseConfigured,
} from './parse.js';
import {
  promptConfiguredResult,
  selectRepair,
} from './prompt.js';
import {
  findRepairs,
  type CommandRepair,
  type RepairTemplate,
} from './repair.js';
import { runConfiguredHandler } from './runner.js';
import type {
  CommandDefinition,
  GroupDefinition,
  GroupOptions,
  ValueConditionDefinition,
} from './schema.js';
import {
  copyCommand,
  getCommandDefinition,
  setCommandDefinition,
} from './store.js';
import type {
  CommandArguments,
  CommandHook,
  CommandType,
  commandTypeKey,
  DuplicateArgument,
  DuplicateGroup,
  DuplicateSubcommand,
  EmptyObject,
  FieldCondition,
  HandledCommand,
  HandlerContext,
  HandlerResult,
  Infer,
  RelationValue,
  RequiresIfValueCount,
  RunOptions,
  RunParsedOptions,
  Simplify,
  StringKeyOf,
} from './types.js';
import {
  validateArgument,
  validateCommandAlias,
  validateCommandName,
} from './validation/definition.js';
import { validateCommandHelpHeading } from './validation/options.js';

function toValueConditions(
  conditions: readonly (readonly [string, unknown])[],
): readonly ValueConditionDefinition[] {
  return conditions.map(([source, expected,]) => ({ source, expected }));
}

function validateValueConditions(
  conditions: readonly ValueConditionDefinition[],
): void {
  const duplicate = conditions.some(
    (condition, index) =>
      conditions.findIndex(
        (candidate) =>
          candidate.source === condition.source
          && Object.is(candidate.expected, condition.expected),
      ) !== index,
  );
  if (duplicate) {
    throw new TypeError('A conditional requirement cannot contain duplicate conditions');
  }
}

function updateGroupRelations(
  groups: readonly GroupDefinition[],
  groupName: string,
  relation: 'requires' | 'conflicts',
  targets: readonly string[],
): readonly GroupDefinition[] {
  const group = groups.find(({ name }) => name === groupName);
  if (group === undefined) {
    throw new TypeError(`Unknown argument group: ${groupName}`);
  }
  const combined = [...group[relation], ...targets];
  if (new Set(combined).size !== combined.length) {
    throw new TypeError(`Group '${groupName}' has duplicate ${relation}`);
  }
  return groups.map((current) => current.name === groupName ? { ...current, [relation]: combined } : current);
}

/** Internal immutable command configurator. */
export class Command<
  const Name extends string,
  Fields extends object = EmptyObject,
  Subcommands extends Record<string, unknown> = EmptyObject,
  SubcommandRequired extends boolean = false,
  Groups extends string = never,
> implements CommandType<Name, Fields, Subcommands, SubcommandRequired, Groups> {
  declare readonly [commandTypeKey]: readonly [
    Name,
    Fields,
    Subcommands,
    SubcommandRequired,
    Groups,
    EmptyObject,
  ];

  constructor(definition: CommandDefinition) {
    setCommandDefinition(this, definition);
  }

  private with<
    NextFields extends object = Fields,
    NextSubcommands extends Record<string, unknown> = Subcommands,
    NextRequired extends boolean = SubcommandRequired,
    NextGroups extends string = Groups,
  >(
    patch: Partial<CommandDefinition>,
  ): Command<Name, NextFields, NextSubcommands, NextRequired, NextGroups> {
    return new Command(copyCommand(getCommandDefinition(this), patch));
  }

  /**
   * Groups this command under a named heading in its parent's help and documentation.
   *
   * @param {string} text - Text to display.
   * @returns {Command} A new command with this setting.
   */
  helpHeading(text: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    validateCommandHelpHeading(text);
    return this.with({ helpHeading: text });
  }

  /**
   * Sets the short command description shown in help and completion.
   *
   * @param {string} text - Text to display.
   * @returns {Command} A new command with this setting.
   */
  about(text: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ about: text });
  }

  /**
   * Sets the extended command description shown in full help.
   *
   * @param {string} text - Text to display.
   * @returns {Command} A new command with this setting.
   */
  longAbout(text: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ longAbout: text });
  }

  /**
   * Sets the author line shown in generated help.
   *
   * @param {string} text - Text to display.
   * @returns {Command} A new command with this setting.
   */
  author(text: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ author: text });
  }

  /**
   * Adds text before the generated help content.
   *
   * @param {string} text - Text to display.
   * @returns {Command} A new command with this setting.
   */
  beforeHelp(text: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ beforeHelp: text });
  }

  /**
   * Adds text after the generated help content.
   *
   * @param {string} text - Text to display.
   * @returns {Command} A new command with this setting.
   */
  afterHelp(text: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ afterHelp: text });
  }

  /**
   * Replaces the generated usage line with exact text.
   *
   * @param {string} usage - Complete usage line.
   * @returns {Command} A new command with this setting.
   */
  overrideUsage(usage: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ overrideUsage: usage });
  }

  /**
   * Replaces all generated help output with exact text.
   *
   * @param {string} help - Complete help text.
   * @returns {Command} A new command with this setting.
   */
  overrideHelp(help: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ overrideHelp: help });
  }

  /**
   * Adds a parseable alias that is hidden from help and completion.
   *
   * @param {string} alias - Alternative command spelling.
   * @returns {Command} A new command with this setting.
   */
  alias(alias: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    validateCommandName(alias);
    const definition = getCommandDefinition(this);
    validateCommandAlias(definition, alias);
    return this.with({
      aliases: [...definition.aliases, { name: alias, visible: false }],
    });
  }

  /**
   * Adds a parseable alias that is shown in help and completion.
   *
   * @param {string} alias - Alternative command spelling.
   * @returns {Command} A new command with this setting.
   */
  visibleAlias(alias: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    validateCommandName(alias);
    const definition = getCommandDefinition(this);
    validateCommandAlias(definition, alias);
    return this.with({
      aliases: [...definition.aliases, { name: alias, visible: true }],
    });
  }

  /**
   * Accepts an unambiguous prefix of a subcommand name or alias.
   *
   * @param {boolean} [enabled] - Whether to enable this behavior.
   * @returns {Command} A new command with this setting.
   */
  inferSubcommands(
    enabled = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ inferSubcommands: enabled });
  }

  /**
   * Rejects explicit local arguments when a subcommand is selected.
   *
   * @param {boolean} [enabled] - Whether to enable this behavior.
   * @returns {Command} A new command with this setting.
   */
  argsConflictWithSubcommands(
    enabled = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ argsConflictWithSubcommands: enabled });
  }

  /**
   * Allows later CLI occurrences of non-repeatable options and ordinary flags to replace earlier values.
   *
   * @param {boolean} [enabled] - Whether to enable this behavior.
   * @returns {Command} A new command with this setting.
   */
  argsOverrideSelf(
    enabled = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ argsOverrideSelf: enabled });
  }

  /**
   * Disables the generated `help` subcommand.
   *
   * @param {boolean} [disabled] - Whether to disable this shortcut.
   * @returns {Command} A new command with this setting.
   */
  disableHelpSubcommand(
    disabled = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ disableHelpSubcommand: disabled });
  }

  /**
   * Disables the generated `-h` and `--help` flags.
   *
   * @param {boolean} [disabled] - Whether to disable this shortcut.
   * @returns {Command} A new command with this setting.
   */
  disableHelpFlag(
    disabled = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ disableHelpFlag: disabled });
  }

  /**
   * Disables the generated `-V` and `--version` flags.
   *
   * @param {boolean} [disabled] - Whether to disable this shortcut.
   * @returns {Command} A new command with this setting.
   */
  disableVersionFlag(
    disabled = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ disableVersionFlag: disabled });
  }

  /**
   * Hides generated help and version flags and color switches from descendant help text.
   *
   * @param {boolean} [hidden] - Whether to hide it from display.
   * @returns {Command} A new command with this setting.
   */
  hideStandardFlagsInSubcommandHelp(
    hidden = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ hideStandardFlagsInSubcommandHelp: hidden });
  }

  /**
   * Sets the version text printed by `-V` and `--version`.
   *
   * @param {string} version - Version string.
   * @returns {Command} A new command with this setting.
   */
  version(version: string): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ version });
  }

  /**
   * Hides this command from parent help and completion while keeping it parseable.
   *
   * @param {boolean} [hidden] - Whether to hide it from display.
   * @returns {Command} A new command with this setting.
   */
  hide(hidden = true): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ hidden });
  }

  /**
   * Adds an argument and merges its exact output into the parse result.
   *
   * @param {ArgumentType} argument - Argument declaration.
   * @returns {Command} A new command with this setting.
   */
  arg<
    const ArgumentName extends string,
    Value,
    Output,
    const Kind extends ArgumentKind,
    const Cardinality extends ArgumentCardinality,
    const Global extends boolean,
  >(
    argument:
      & ArgumentType<ArgumentName, Value, Output, Kind, Cardinality, Global>
      & (ArgumentName extends keyof Fields ? DuplicateArgument<ArgumentName>
        : unknown),
  ): Command<
    Name,
    Simplify<Fields & Record<ArgumentName, Output>>,
    Subcommands,
    SubcommandRequired,
    Groups
  > {
    const definition = getCommandDefinition(this);
    const argumentDefinition = getArgumentDefinition(argument);
    validateArgument(definition, argumentDefinition);
    return this.with<Simplify<Fields & Record<ArgumentName, Output>>>({
      arguments: [...definition.arguments, argumentDefinition],
    });
  }

  /**
   * Adds a subcommand and creates a discriminated union in result.subcommand.
   *
   * @param {CommandType} child - Command to register.
   * @returns {Command} A new command with this setting.
   */
  subcommand<
    const ChildName extends string,
    ChildFields extends object,
    ChildSubcommands extends Record<string, unknown>,
    ChildRequired extends boolean,
    ChildGroups extends string,
  >(
    child:
      & CommandType<ChildName, ChildFields, ChildSubcommands, ChildRequired, ChildGroups>
      & (ChildName extends keyof Subcommands ? DuplicateSubcommand<ChildName>
        : unknown),
  ): Command<
    Name,
    Fields,
    Simplify<
      & Subcommands
      & Record<
        ChildName,
        CommandType<ChildName, ChildFields, ChildSubcommands, ChildRequired, ChildGroups>
      >
    >,
    SubcommandRequired,
    Groups
  > {
    const definition = getCommandDefinition(this);
    const childDefinition = getCommandDefinition(child);
    const childNames = new Set([
      childDefinition.name,
      ...childDefinition.aliases.map(({ name }) => name),
    ]);
    if (!definition.disableHelpSubcommand && childNames.has('help')) {
      throw new TypeError(
        'Subcommand name or alias \'help\' conflicts with the generated help subcommand',
      );
    }
    const duplicate = definition.subcommands
      .flatMap((current) => [
        current.name,
        ...current.aliases.map(({ name }) => name),
      ])
      .find((name) => childNames.has(name));
    if (duplicate !== undefined) {
      throw new TypeError(`Duplicate subcommand name or alias: ${duplicate}`);
    }
    return this.with<
      Fields,
      Simplify<
        & Subcommands
        & Record<
          ChildName,
          CommandType<ChildName, ChildFields, ChildSubcommands, ChildRequired, ChildGroups>
        >
      >
    >({ subcommands: [...definition.subcommands, childDefinition] });
  }

  /**
   * Selects a child command when the invocation omits a subcommand.
   *
   * @param {string} name - Child to select by default.
   * @returns {Command} A new command with this setting.
   */
  defaultSubcommand(
    name: string,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const definition = getCommandDefinition(this);
    const child = definition.subcommands.find((candidate) => candidate.name === name);
    if (child === undefined) {
      throw new TypeError(`Unknown default subcommand: ${name}`);
    }
    return this.with({ defaultSubcommand: child.name });
  }

  /**
   * Makes result.subcommand non-optional.
   *
   * @returns {Command} A new command with this setting.
   */
  requireSubcommand(): Command<Name, Fields, Subcommands, true, Groups> {
    return this.with<Fields, Subcommands, true>({ subcommandRequired: true });
  }

  /**
   * Displays help when no argument or subcommand was supplied.
   *
   * @param {boolean} [enabled] - Whether to enable this behavior.
   * @returns {Command} A new command with this setting.
   */
  argRequiredElseHelp(
    enabled = true,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ argRequiredElseHelp: enabled });
  }

  /**
   * Requires target when source is present. Names are checked by TypeScript.
   *
   * @param {Source} source - Argument that activates the rule.
   * @param {Target} target - Argument affected by the rule.
   * @returns {Command} A new command with this setting.
   */
  requires<
    const Source extends StringKeyOf<Fields>,
    const Target extends Exclude<StringKeyOf<Fields>, Source>,
  >(
    source: Source,
    target: Target,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const definition = getCommandDefinition(this);
    return this.with({
      requirements: [...definition.requirements, { source, target }],
    });
  }

  /**
   * Requires a target when the source matches, optionally constraining its total value count.
   *
   * @param {Source} source - Argument that activates the rule.
   * @param {RelationValue<Fields[Source]>} expected - Parsed value that activates the rule.
   * @param {Target} target - Argument affected by the rule.
   * @param {RequiresIfValueCount} [valueCount] - Limits on the total values across all target occurrences.
   * @returns {Command} A new command with this setting.
   */
  requiresIf<
    const Source extends StringKeyOf<Fields>,
    const Target extends Exclude<StringKeyOf<Fields>, Source>,
  >(
    source: Source,
    expected: RelationValue<Fields[Source]>,
    target: Target,
    valueCount?: RequiresIfValueCount,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const definition = getCommandDefinition(this);
    return this.with({
      conditionalRequirements: [
        ...definition.conditionalRequirements,
        { source, expected, target, ...(valueCount === undefined ? {} : { valueCount: Object.freeze({ ...valueCount }) }) },
      ],
    });
  }

  /**
   * Requires target when at least one source equals its expected value.
   *
   * @param {Conditions} conditions - Source arguments and expected values.
   * @param {Target} target - Argument affected by the rule.
   * @returns {Command} A new command with this setting.
   */
  requiredIfAny<
    const Conditions extends readonly [
      FieldCondition<Fields, never>,
      ...FieldCondition<Fields, never>[],
    ],
    const Target extends Exclude<StringKeyOf<Fields>, Conditions[number][0]>,
  >(
    conditions: Conditions,
    target: Target,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const valueConditions = toValueConditions(conditions);
    validateValueConditions(valueConditions);
    const definition = getCommandDefinition(this);
    return this.with({
      conditionalSetRequirements: [
        ...definition.conditionalSetRequirements,
        { target, conditions: valueConditions, match: 'any' },
      ],
    });
  }

  /**
   * Requires target when every source equals its expected value.
   *
   * @param {Conditions} conditions - Source arguments and expected values.
   * @param {Target} target - Argument affected by the rule.
   * @returns {Command} A new command with this setting.
   */
  requiredIfAll<
    const Conditions extends readonly [
      FieldCondition<Fields, never>,
      ...FieldCondition<Fields, never>[],
    ],
    const Target extends Exclude<StringKeyOf<Fields>, Conditions[number][0]>,
  >(
    conditions: Conditions,
    target: Target,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const valueConditions = toValueConditions(conditions);
    validateValueConditions(valueConditions);
    const definition = getCommandDefinition(this);
    return this.with({
      conditionalSetRequirements: [
        ...definition.conditionalSetRequirements,
        { target, conditions: valueConditions, match: 'all' },
      ],
    });
  }

  /**
   * Requires target unless at least one alternative is present.
   *
   * @param {Alternatives} alternatives - Arguments that can satisfy the requirement.
   * @param {Target} target - Argument affected by the rule.
   * @returns {Command} A new command with this setting.
   */
  requiredUnlessPresent<
    const Alternatives extends readonly [
      StringKeyOf<Fields>,
      ...StringKeyOf<Fields>[],
    ],
    const Target extends Exclude<StringKeyOf<Fields>, Alternatives[number]>,
  >(
    alternatives: Alternatives,
    target: Target,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    if (new Set(alternatives).size !== alternatives.length) {
      throw new TypeError('A required-unless list cannot contain duplicate arguments');
    }
    const definition = getCommandDefinition(this);
    return this.with({
      requiredUnless: [...definition.requiredUnless, { target, alternatives }],
    });
  }

  /**
   * Requires target unless every listed alternative is present.
   *
   * @param {Alternatives} alternatives - Arguments that can satisfy the requirement.
   * @param {Target} target - Argument affected by the rule.
   * @returns {Command} A new command with this setting.
   */
  requiredUnlessAll<
    const Alternatives extends readonly [
      StringKeyOf<Fields>,
      ...StringKeyOf<Fields>[],
    ],
    const Target extends Exclude<StringKeyOf<Fields>, Alternatives[number]>,
  >(
    alternatives: Alternatives,
    target: Target,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    if (new Set(alternatives).size !== alternatives.length) {
      throw new TypeError('A required-unless-all list cannot contain duplicate arguments');
    }
    const definition = getCommandDefinition(this);
    return this.with({
      requiredUnlessAll: [
        ...definition.requiredUnlessAll,
        { target, alternatives },
      ],
    });
  }

  /**
   * Clears target whenever source is explicitly provided.
   *
   * @param {Source} source - Argument that activates the rule.
   * @param {Target} target - Argument affected by the rule.
   * @returns {Command} A new command with this setting.
   */
  overrides<
    const Source extends StringKeyOf<Fields>,
    const Target extends Exclude<StringKeyOf<Fields>, Source>,
  >(
    source: Source,
    target: Target,
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const definition = getCommandDefinition(this);
    return this.with({
      overrides: [...definition.overrides, { source, target }],
    });
  }

  /**
   * Makes the listed arguments mutually exclusive. Names are checked by TypeScript.
   *
   * @param {First} first - First argument name.
   * @param {Second} second - Second argument name.
   * @param {Rest} rest - Additional argument names.
   * @returns {Command} A new command with this setting.
   */
  conflicts<
    const First extends StringKeyOf<Fields>,
    const Second extends Exclude<StringKeyOf<Fields>, First>,
    const Rest extends readonly Exclude<StringKeyOf<Fields>, First>[],
  >(
    first: First,
    second: Second,
    ...rest: Rest
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const names: readonly string[] = [first, second, ...rest];
    if (new Set(names).size !== names.length) {
      throw new TypeError('A conflict list cannot contain duplicate arguments');
    }
    const definition = getCommandDefinition(this);
    return this.with({
      conflicts: [...definition.conflicts, names],
    });
  }

  /**
   * Makes each listed argument conflict with other supplied arguments declared on this command.
   *
   * @param {First} first - First argument name.
   * @param {Rest} rest - Additional argument names.
   * @returns {Command} A new command with this setting.
   */
  exclusive<
    const First extends StringKeyOf<Fields>,
    const Rest extends readonly Exclude<StringKeyOf<Fields>, First>[],
  >(
    first: First,
    ...rest: Rest
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const names: readonly string[] = [first, ...rest];
    const combined = [...getCommandDefinition(this).exclusiveArguments, ...names];
    if (new Set(combined).size !== combined.length) {
      throw new TypeError('An exclusive argument cannot be registered more than once');
    }
    return this.with({ exclusiveArguments: combined });
  }

  /**
   * Defines a clap-style argument group. Member names are checked by TypeScript.
   *
   * @param {GroupName & (GroupName extends Groups ? DuplicateGroup<GroupName> : unknown)} name - Identifier for group relations.
   * @param {Members} members - Names of arguments in the group.
   * @param {GroupOptions} [options] - Group membership constraints.
   * @returns {Command} A new command with this setting.
   */
  group<
    const GroupName extends string,
    const Members extends readonly StringKeyOf<Fields>[],
  >(
    name: GroupName & (GroupName extends Groups ? DuplicateGroup<GroupName> : unknown),
    members: Members,
    options: GroupOptions = {},
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups | GroupName> {
    if (members.length === 0) {
      throw new TypeError(`Argument group '${name}' must contain a member`);
    }
    if (new Set(members).size !== members.length) {
      throw new TypeError(`Argument group '${name}' has duplicate members`);
    }
    const definition = getCommandDefinition(this);
    if (definition.groups.some((group) => group.name === name)) {
      throw new TypeError(`Duplicate argument group: ${name}`);
    }
    return this.with<Fields, Subcommands, SubcommandRequired, Groups | GroupName>({
      groups: [
        ...definition.groups,
        {
          name,
          members,
          required: options.required ?? false,
          multiple: options.multiple ?? false,
          requires: [],
          conflicts: [],
        },
      ],
    });
  }

  /**
   * Requires arguments whenever any member of a group is present.
   *
   * @param {GroupName} groupName - Group whose members activate the rule.
   * @param {Target} target - Argument affected by the rule.
   * @param {Rest} rest - Additional argument names.
   * @returns {Command} A new command with this setting.
   */
  groupRequires<
    const GroupName extends Groups,
    const Target extends StringKeyOf<Fields>,
    const Rest extends readonly Exclude<StringKeyOf<Fields>, Target>[],
  >(
    groupName: GroupName,
    target: Target,
    ...rest: Rest
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const targets: readonly string[] = [target, ...rest];
    return this.with({
      groups: updateGroupRelations(
        getCommandDefinition(this).groups,
        groupName,
        'requires',
        targets,
      ),
    });
  }

  /**
   * Conflicts with arguments whenever any member of a group is present.
   *
   * @param {GroupName} groupName - Group whose members activate the rule.
   * @param {Target} target - Argument affected by the rule.
   * @param {Rest} rest - Additional argument names.
   * @returns {Command} A new command with this setting.
   */
  groupConflicts<
    const GroupName extends Groups,
    const Target extends StringKeyOf<Fields>,
    const Rest extends readonly Exclude<StringKeyOf<Fields>, Target>[],
  >(
    groupName: GroupName,
    target: Target,
    ...rest: Rest
  ): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    const targets: readonly string[] = [target, ...rest];
    return this.with({
      groups: updateGroupRelations(
        getCommandDefinition(this).groups,
        groupName,
        'conflicts',
        targets,
      ),
    });
  }

  /**
   * Attaches a callback with the exact parsed argument type at this point.
   *
   * @param {(args: CommandArguments<Fields, Subcommands, SubcommandRequired>, context: HandlerContext) => Result} handler - Callback for the selected command.
   * @returns {HandledCommand} A new command with the callback attached.
   */
  handler<
    Result extends HandlerResult | PromiseLike<HandlerResult>,
  >(
    handler: (
      args: CommandArguments<Fields, Subcommands, SubcommandRequired>,
      context: HandlerContext,
    ) => Result,
  ): HandledCommand<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ handler });
  }

  /**
   * Attaches a lifecycle hook that runs before the selected handler.
   *
   * @param {CommandHook} hook - Callback for this lifecycle stage.
   * @returns {Command} A new command with this setting.
   */
  setup(hook: CommandHook): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ setup: hook });
  }

  /**
   * Attaches a lifecycle hook that runs after the selected handler.
   *
   * @param {CommandHook} hook - Callback for this lifecycle stage.
   * @returns {Command} A new command with this setting.
   */
  cleanup(hook: CommandHook): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ cleanup: hook });
  }

  /**
   * Enables the built-in `--json` output flag.
   *
   * @param {boolean} [enabled] - Whether to enable this behavior.
   * @returns {Command} A new command with this setting.
   */
  enableJsonFlag(enabled = true): Command<Name, Fields, Subcommands, SubcommandRequired, Groups> {
    return this.with({ enableJsonFlag: enabled });
  }

  /**
   * Parses explicit argv. User-facing failures throw CliError.
   *
   * @param {readonly string[]} argv - Command-line tokens without the runtime or script name.
   * @param {ParseOptions} [options] - Sources and settings for parsing.
   * @returns {ParseOutcome<Infer<this>>} Parsed values or a control-flow outcome.
   */
  parse(argv: readonly string[], options: ParseOptions = {}): ParseOutcome<Infer<this>> {
    const definition = getCommandDefinition(this);
    return parseConfigured<Infer<this>>(
      definition,
      argv,
      handlerColorEnabled(options),
      options,
    );
  }

  /**
   * Parses argv without exceptions for expected CLI outcomes.
   *
   * @param {readonly string[]} argv - Command-line tokens without the runtime or script name.
   * @param {ParseOptions} [options] - Sources and settings for parsing.
   * @returns {ParseResult<Infer<this>>} Parse outcome including any CLI failure.
   */
  tryParse(argv: readonly string[], options: ParseOptions = {}): ParseResult<Infer<this>> {
    const definition = getCommandDefinition(this);
    return tryParseConfigured<Infer<this>>(
      definition,
      argv,
      handlerColorEnabled(options),
      options,
    );
  }

  repair(argv: readonly string[], options: ParseOptions = {}): readonly CommandRepair[] {
    return findRepairs(getCommandDefinition(this), argv, this.tryParse(argv, options), handlerColorEnabled(options), options).verified.map(
      (candidate) => candidate.repair,
    );
  }

  repairTemplates(argv: readonly string[], options: ParseOptions = {}): readonly RepairTemplate<Infer<this>>[] {
    return findRepairs(getCommandDefinition(this), argv, this.tryParse(argv, options), handlerColorEnabled(options), options).templates;
  }

  /** Parses argv and runs the deepest configured handler. */
  run(argv?: readonly string[]): Promise<number>;
  run(options?: RunOptions): Promise<number>;
  run(argvOrOptions: readonly string[] | RunOptions = {}): Promise<number> {
    const options: RunOptions = Array.isArray(argvOrOptions)
      ? { argv: argvOrOptions }
      : argvOrOptions as RunOptions;
    const argv = options.argv ?? Bun.argv.slice(2);
    const env = options.env ?? Bun.env;
    if (readEnv(env, 'KONSTIT_CLI_COMPLETE') === '1') {
      return import('../completion/dynamic.js').then(
        ({ runDynamicCompletionRequest }) =>
          runDynamicCompletionRequest(this, {
            argv,
            env,
            repair: options.repair !== undefined,
            ...(options.argumentFiles === undefined ? {} : { argumentFiles: options.argumentFiles }),
            ...(options.config === undefined ? {} : { config: options.config }),
            ...(options.stdout === undefined ? {} : { stdout: options.stdout }),
          }),
      );
    }
    const definition = getCommandDefinition(this);
    const defaultColor = handlerColorEnabled(options);
    const parsed = tryParseConfigured<Infer<this>>(
      definition,
      argv,
      defaultColor,
      options,
    );
    if (parsed.type === 'error' && options.repair !== undefined) {
      const { verified: candidates, templates } = findRepairs<Infer<this>>(definition, argv, parsed, defaultColor, options);
      if (
        candidates.length > 0 || (templates.length > 0 && (options.repair === 'interactive' || (!options.prompt && !options.interactive)))
      ) {
        const choices = candidates.map((candidate) => candidate.repair);
        return selectRepair(definition, defaultColor, options, choices, templates, parsed.error).then((selection) => {
          if (selection !== undefined && !options.signal?.aborted) {
            if (typeof selection !== 'number') {
              return runConfiguredHandler(definition, selection, options);
            }
            const selected = candidates[selection];
            if (selected) {
              return runConfiguredHandler(definition, selected.result, options);
            }
          }
          return runConfiguredHandler(definition, parsed, options, choices, templates);
        });
      }
    }
    if (options.prompt === undefined && options.interactive !== true) {
      return runConfiguredHandler(definition, parsed, options);
    }
    return promptConfiguredResult(
      definition,
      argv,
      parsed,
      defaultColor,
      options,
    ).then((prompted) => runConfiguredHandler(definition, prompted, options));
  }

  /**
   * Executes a result from this command's parse or tryParse without parsing again.
   *
   * @param {ParseResult<Infer<this>>} result - Result of parsing the invocation.
   * @param {RunParsedOptions} [options] - Execution and output settings.
   * @returns {Promise<number>} Exit status after dispatch.
   */
  runParsed(
    result: ParseResult<Infer<this>>,
    options: RunParsedOptions = {},
  ): Promise<number> {
    return runConfiguredHandler(getCommandDefinition(this), result, options);
  }

  /**
   * Renders the complete help text for this command.
   *
   * @returns {string} Formatted help including usage.
   */
  renderHelp(): string {
    const definition = getCommandDefinition(this);
    return renderHelp(definition, [definition.name], []);
  }

  /**
   * Renders the usage line for this command.
   *
   * @returns {string} Formatted usage line.
   */
  renderUsage(): string {
    const definition = getCommandDefinition(this);
    return renderUsageText(definition, [definition.name], []);
  }
}
