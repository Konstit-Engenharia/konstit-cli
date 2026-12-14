import type {
  ArgumentArityMetadata,
  ArgumentMetadata,
} from './types.js';

type Arity = ArgumentArityMetadata & { readonly repeatable: boolean; };

export type RequirementRule =
  | 'requires'
  | 'requiresIf'
  | 'requiresValue'
  | 'requiredIfAny'
  | 'requiredIfAll'
  | 'requiredUnlessPresent'
  | 'requiredUnlessAll'
  | 'requiresGroup'
  | 'requiredGroup'
  | 'subcommandRequired'
  | 'defaultToHelp';

type Detail =
  | { readonly kind: 'command-removed' | 'global-removed' | 'field-removed' | 'field-required'; }
  | { readonly kind: 'argument-removed'; readonly argumentKind: ArgumentMetadata['kind']; }
  | { readonly kind: 'argument-required'; readonly presence: 'required' | 'without-subcommand'; }
  | { readonly kind: 'alias-removed'; readonly alias: string; }
  | { readonly kind: 'choice-removed'; readonly choice: string; }
  | { readonly kind: 'arity-changed'; readonly previous: Arity; readonly current: Arity; }
  | { readonly kind: 'default-changed'; readonly defaultKind: 'value' | 'missing' | 'conditional'; }
  | { readonly kind: 'conflict-added'; readonly arguments: readonly string[]; }
  | { readonly kind: 'requirement-added'; readonly rule: RequirementRule; readonly arguments: readonly string[]; };

export type Finding = Detail & {
  /** Declared argument name for an argument or nested parser change. */
  readonly argumentName?: string;
  /** Path within an argument parser, using field names and zero-based tuple or union positions. */
  readonly parserPath?: readonly (string | number)[];
  /** Human-readable summary, excluding default and condition values. */
  readonly message: string;
};

/** One potential CLI incompatibility, located in the previous release's command tree. */
export type CommandChange = Finding & { readonly commandPath: readonly string[]; };

/** Stable categories returned by diffCommands(). */
export type CommandChangeKind = CommandChange['kind'];

export type Report = (finding: Finding) => void;

export function aliasesRemoved(
  previous: readonly string[],
  accepts: (spelling: string) => boolean,
  report: Report,
  location: Pick<Finding, 'argumentName' | 'parserPath'> = {},
): void {
  for (const alias of previous) {
    if (!accepts(alias)) {
      report({ ...location, kind: 'alias-removed', alias, message: `Removed spelling '${alias}'` });
    }
  }
}

export function defaultsChanged(
  previous: Pick<ArgumentMetadata, 'hasDefaultValue' | 'defaultValue' | 'defaultValues'>,
  current: typeof previous,
): boolean {
  return previous.hasDefaultValue !== current.hasDefaultValue
    || !Bun.deepEquals(previous.defaultValue, current.defaultValue)
    || !Bun.deepEquals(previous.defaultValues, current.defaultValues);
}
