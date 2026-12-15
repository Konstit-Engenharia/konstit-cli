import type { CommandType } from '../command/types.js';
import type {
  ArgumentMetadata,
  CommandMetadata,
  CommandMetadataOptions,
} from './types.js';

import {
  aliasesRemoved,
  changeSeverity,
  defaultsChanged,
  type CommandChange,
  type Report,
} from './changes.js';
import { describeCommand } from './describe.js';
import { diffParsers } from './diff-parsers.js';
import { diffRelations } from './diff-relations.js';

/**
 * Reports changes from the previous release to the current one, classified by CLI compatibility. Pass live commands or
 * saved describeCommand() snapshots in either position. Options apply only when describing live commands. Snapshots
 * retain their original visibility.
 *
 * @param {CommandType | CommandMetadata} previous - Earlier command or metadata snapshot.
 * @param {CommandType | CommandMetadata} current - New command or metadata snapshot.
 * @param {CommandMetadataOptions} [options] - Settings for creating comparable snapshots.
 * @returns {readonly CommandChange[]} Changes between the two versions.
 */
export function diffCommands(
  previous: CommandType | CommandMetadata,
  current: CommandType | CommandMetadata,
  options: CommandMetadataOptions = {},
): readonly CommandChange[] {
  const snapshot = (input: CommandType | CommandMetadata) => 'arguments' in input ? input : describeCommand(input, options);
  const changes: CommandChange[] = [];
  compareCommand(snapshot(previous), snapshot(current), changes);
  return Object.freeze(changes);
}

function compareCommand(
  previous: CommandMetadata,
  current: CommandMetadata | undefined,
  changes: CommandChange[],
): void {
  const commandPath = Object.freeze([...previous.path]);
  const report: Report = (finding) => changes.push(Object.freeze({ commandPath, severity: changeSeverity(finding), ...finding }));
  const accepted = new Set(current?.aliases.map(({ name }) => name));
  if (current === undefined || (current.name !== previous.name && !accepted.has(previous.name))) {
    report({ kind: 'command-removed', message: `Removed command '${commandPath.join(' ')}'` });
    return;
  }
  accepted.add(current.name);
  aliasesRemoved(
    previous.aliases.map(({ name }) => name),
    (name) => accepted.has(name),
    report,
  );

  // Globals are compared once at their declaration, never at each inherited copy.
  const before = new Map(previous.arguments.map((arg) => [arg.name, arg]));
  const after = new Map(current.arguments.map((arg) => [arg.name, arg]));
  // The first matching default wins within each target, independently of other targets.
  const oldDefaults = Map.groupBy(previous.defaultIf, ({ target }) => target);
  const newDefaults = Map.groupBy(current.defaultIf, ({ target }) => target);
  for (const argument of previous.arguments) {
    const next = after.get(argument.name);
    if (next === undefined) {
      report({
        kind: 'argument-removed',
        argumentName: argument.name,
        argumentKind: argument.kind,
        message: `Removed ${argument.kind} '${argument.name}'`,
      });
    } else {
      compareArgument(argument, next, report);
      const argumentName = argument.name;
      if (!Bun.deepEquals(oldDefaults.get(argumentName), newDefaults.get(argumentName))) {
        report({
          kind: 'default-changed',
          argumentName,
          defaultKind: 'conditional',
          message: `Changed conditional defaults for '${argumentName}'`,
        });
      }
    }
  }
  for (const { name, presence } of current.arguments) {
    const oldPresence = before.get(name)?.presence;
    if (
      (presence === 'required' || presence === 'without-subcommand')
      && oldPresence !== 'required'
      && presence !== oldPresence
    ) {
      const when = presence === 'required' ? '' : ' without a subcommand';
      report({
        kind: 'argument-required',
        argumentName: name,
        presence,
        message: `Argument '${name}' is now required${when}`,
      });
    }
  }
  diffRelations(previous, current, report);
  const children = new Map(current.subcommands.map((child) => [child.name, child]));
  for (const child of current.subcommands) {
    for (const alias of child.aliases) {
      children.set(alias.name, child);
    }
  }
  for (const child of previous.subcommands) {
    compareCommand(child, children.get(child.name), changes);
  }
}

function spellings(argument: ArgumentMetadata): string[] {
  const names = argument.aliases.map((alias) => `--${alias}`);
  if (argument.long !== undefined) {
    names.push(`--${argument.long}`);
  }
  if (argument.negativeLong !== undefined) {
    names.push(`--${argument.negativeLong}`);
  }
  if (argument.short !== undefined) {
    names.push(`-${argument.short}`);
  }
  return names;
}

function compareArgument(previous: ArgumentMetadata, current: ArgumentMetadata, report: Report): void {
  const argumentName = previous.name;
  const accepted = new Set(spellings(current));
  aliasesRemoved(spellings(previous), (name) => accepted.has(name), report, { argumentName });
  if (previous.global && !current.global) {
    report({ kind: 'global-removed', argumentName, message: `Argument '${argumentName}' is no longer global` });
  }
  const before = { ...previous.arity, repeatable: previous.repeatable };
  const after = { ...current.arity, repeatable: current.repeatable };
  if (!Bun.deepEquals(before, after)) {
    report({
      kind: 'arity-changed',
      argumentName,
      previous: Object.freeze(before),
      current: Object.freeze(after),
      message: `Changed value count or repeatability for '${argumentName}'`,
    });
  }
  if (defaultsChanged(previous, current)) {
    report({
      kind: 'default-changed',
      argumentName,
      defaultKind: 'value',
      message: `Changed default for '${argumentName}'`,
    });
  }
  if (
    previous.hasDefaultMissingValue !== current.hasDefaultMissingValue
    || !Bun.deepEquals(previous.defaultMissingValue, current.defaultMissingValue)
  ) {
    report({
      kind: 'default-changed',
      argumentName,
      defaultKind: 'missing',
      message: `Changed missing-value default for '${argumentName}'`,
    });
  }
  if (previous.parser && current.parser) {
    diffParsers(previous.parser, current.parser, { argumentName }, report);
  }
}
