import type { ArgumentDefinition } from '../../argument/types.js';
import type {
  DynamicCompletionCandidate,
  DynamicCompletionConflict,
  DynamicCompletionResult,
  ScanState,
} from './types.js';

import { suppliedArgument } from '../../command/parsing/argument-state.js';
import { argumentOptions } from '../default-subcommand.js';

function label(arg: ArgumentDefinition): string {
  if (arg.hidden || arg.sensitive) {
    return 'another argument';
  }
  return arg.long ? '--' + arg.long : '<' + arg.name + '>';
}

// Conflicts, including exclusivity, only apply within the declaring command.
// Use its saved locals when completing an inherited global after a subcommand.
export function conflictInfo(state: ScanState, arg: ArgumentDefinition): { reason?: string; hint?: string; } {
  const owner = state.owners.get(arg.name)!;
  const scope = state.scopes.get(owner) ?? state;
  const pending = state.cursor.state;
  const continuing = pending.kind === 'option-values' && pending.argument === arg && pending.consumed > 0;
  if (
    !continuing
    && !owner.argsOverrideSelf
    && !arg.repeatable
    && arg.kind !== 'count'
    && suppliedArgument(scope, arg.name)?.input === 'cli'
  ) {
    return { reason: 'Already supplied' };
  }
  const incompatible = new Set<string>();
  for (const set of owner.conflicts) {
    if (set.includes(arg.name)) {
      for (const name of set) {
        incompatible.add(name);
      }
    }
  }
  for (const group of owner.groups) {
    if (group.members.includes(arg.name)) {
      if (!group.multiple) {
        for (const name of group.members) {
          incompatible.add(name);
        }
      }
      for (const name of group.conflicts) {
        incompatible.add(name);
      }
    }
    if (group.conflicts.includes(arg.name)) {
      for (const name of group.members) {
        incompatible.add(name);
      }
    }
  }
  const exclusive = owner.exclusiveArguments.includes(arg.name);
  if (!exclusive && !incompatible.size && !owner.exclusiveArguments.length) {
    return {};
  }
  const labels: string[] = [];
  for (const other of owner.arguments) {
    if (
      other === arg
      || !(exclusive || owner.exclusiveArguments.includes(other.name) || incompatible.has(other.name))
    ) {
      continue;
    }
    if (owner.overrides.some((rule) => rule.source === arg.name && rule.target === other.name)) {
      continue;
    }
    if (suppliedArgument(scope, other.name)) {
      return { reason: 'Conflicts with ' + label(other) };
    }
    if (!other.hidden && !other.sensitive) {
      labels.push(label(other));
    }
  }
  if (exclusive) {
    return { hint: 'Use alone' };
  }
  return labels.length ? { hint: 'Conflicts with ' + labels.join(', ') } : {};
}

export function filterConflicts(
  state: ScanState,
  candidates: readonly DynamicCompletionCandidate[],
): Pick<DynamicCompletionResult, 'candidates' | 'conflicts'> {
  const { command, args } = state.active;
  const reasons = new Map<string, string>();
  const hints = new Map<string, string>();
  for (const arg of args) {
    if (arg.hidden || arg.kind === 'positional') {
      continue;
    }
    const { reason, hint } = conflictInfo(state, arg);
    for (const spelling of argumentOptions(arg)) {
      if (reason) {
        reasons.set(spelling, reason);
      }
      if (hint) {
        hints.set(spelling, hint);
      }
    }
  }
  if (command.argsConflictWithSubcommands) {
    const local = command.arguments.find((arg) => !arg.global && suppliedArgument(state, arg.name)?.input === 'cli');
    if (local) {
      for (const child of command.subcommands) {
        const reason = 'Conflicts with ' + label(local);
        reasons.set(child.name, reason);
        for (const alias of child.aliases) {
          reasons.set(alias.name, reason);
        }
      }
    }
  }
  const conflicts: DynamicCompletionConflict[] = [];
  const visible: DynamicCompletionCandidate[] = [];
  for (const candidate of candidates) {
    const value = candidate.value.split('=', 1)[0]!;
    const reason = reasons.get(value);
    if (reason) {
      conflicts.push(Object.freeze({ value, reason }));
      continue;
    }
    const hint = hints.get(value);
    visible.push(
      hint
        ? Object.freeze({
          ...candidate,
          description: candidate.description ? candidate.description + ' · ' + hint : hint,
        })
        : candidate,
    );
  }
  return { candidates: visible, ...(conflicts.length ? { conflicts: Object.freeze(conflicts) } : {}) };
}
