import type {
  Finding,
  Report,
  RequirementRule,
} from './changes.js';
import type { CommandMetadata } from './types.js';

import { toMetadataValue } from './value.js';

// Compare the pairs forbidden by each declaration, independent of grouping or order.
function conflicts(command: CommandMetadata): Map<string, readonly string[]> {
  const pairs = new Map<string, readonly string[]>();
  const add = (left: string, right: string) => {
    if (left === right) {
      return;
    }
    const pair = [left, right].sort();
    pairs.set(JSON.stringify(pair), pair);
  };
  const excludeTogether = (names: readonly string[]) => {
    for (const [index, name,] of names.entries()) {
      for (const other of names.slice(index + 1)) {
        add(name, other);
      }
    }
  };
  for (const names of command.conflicts) {
    excludeTogether(names);
  }
  for (const exclusive of command.exclusiveArguments) {
    for (const { name } of command.arguments) {
      add(exclusive, name);
    }
  }
  for (const group of command.groups) {
    if (!group.multiple) {
      excludeTogether(group.members);
    }
    for (const member of group.members) {
      for (const conflict of group.conflicts) {
        add(member, conflict);
      }
    }
  }
  return pairs;
}

function requirements(command: CommandMetadata): Map<string, Finding> {
  const rules = new Map<string, Finding>();
  function add(rule: RequirementRule, names: string[], message: string, conditions: unknown = null): void {
    // Include comparisons in the identity without copying values into diagnostics.
    const key = JSON.stringify([rule, names, toMetadataValue(conditions)]);
    rules.set(key, { kind: 'requirement-added', rule, arguments: Object.freeze(names), message });
  }
  function requires(source: string, target: string): void {
    add('requires', [source, target], `'${source}' now requires '${target}'`);
  }
  for (const { source, target } of command.requirements) {
    requires(source, target);
  }
  for (const { source, target, ...condition } of command.conditionalRequirements) {
    add('requiresIf', [source, target], `'${source}' conditionally requires '${target}'`, [
      command.requirementConditionInput ?? 'resolved',
      condition,
    ]);
  }
  for (const { source, target, ...condition } of command.requiresValue) {
    add('requiresValue', [source, target], `'${source}' requires a specific value of '${target}'`, condition);
  }
  for (const { conditions, match, target } of command.conditionalSetRequirements) {
    const rule = match === 'any' ? 'requiredIfAny' : 'requiredIfAll';
    const sorted = conditions.map((condition) => JSON.stringify(toMetadataValue(condition))).sort();
    add(rule, [...conditions.map(({ source }) => source).sort(), target], `'${target}' gained a ${rule} condition`, [
      command.requirementConditionInput ?? 'supplied',
      sorted,
    ]);
  }
  for (
    const [rule, exceptions,] of [
      ['requiredUnlessPresent', command.requiredUnless],
      ['requiredUnlessAll', command.requiredUnlessAll],
    ] as const
  ) {
    for (const { target, alternatives } of exceptions) {
      add(rule, [target, ...alternatives.toSorted()], `'${target}' gained a ${rule} condition`);
    }
  }
  for (const group of command.groups) {
    const members = [...group.members].sort();
    if (group.required) {
      add('requiredGroup', members, `Group '${group.name}' is now required`);
    }
    for (const member of members) {
      for (const target of group.requires) {
        requires(member, target);
      }
    }
    for (const { source, group: name } of command.groupRequirements ?? []) {
      if (name === group.name) {
        add('requiresGroup', [source, ...members], `'${source}' now requires group '${name}'`);
      }
    }
  }
  if (command.subcommandRequired) {
    add('subcommandRequired', [], 'A subcommand is now required');
  }
  if (command.argRequiredElseHelp) {
    add('defaultToHelp', [], 'An empty invocation now displays help');
  }
  return rules;
}

export function diffRelations(previous: CommandMetadata, current: CommandMetadata, report: Report): void {
  const before = conflicts(previous);
  for (const [key, pair,] of conflicts(current)) {
    if (!before.has(key)) {
      report({
        kind: 'conflict-added',
        arguments: Object.freeze(pair),
        message: `'${pair[0]}' now conflicts with '${pair[1]}'`,
      });
    }
  }
  if (current.argsConflictWithSubcommands && !previous.argsConflictWithSubcommands) {
    report({
      kind: 'conflict-added',
      arguments: Object.freeze([]),
      message: 'Local arguments now conflict with subcommands',
    });
  }
  const existing = requirements(previous);
  for (const [key, rule,] of requirements(current)) {
    if (!existing.has(key)) {
      report(rule);
    }
  }
}
