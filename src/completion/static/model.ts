import type { ArgumentDefinition } from '../../argument/types.js';
import type { CommandDefinition } from '../../command/schema.js';

import { parserCompletionCandidates } from '../../parser/completions.js';
import {
  argumentOptions,
  builtinOptions,
  defaultOptions,
} from '../default-subcommand.js';

interface CommandPath {
  readonly id: string;
  readonly definition: CommandDefinition;
  readonly arguments: readonly ArgumentDefinition[];
  readonly children: readonly CommandPath[];
}

export function flattenCommands(root: CommandDefinition): readonly CompletionNode[] {
  const nodes: CommandPath[] = [];
  const visit = (
    definition: CommandDefinition,
    id: string,
    inheritedGlobals: readonly ArgumentDefinition[],
  ): CommandPath => {
    // A definition can be reused under parents with different inherited globals.
    const children: CommandPath[] = [];
    const node = { id, definition, arguments: [...definition.arguments, ...inheritedGlobals], children };
    nodes.push(node);
    const globalsForChildren = [...inheritedGlobals, ...definition.arguments.filter(({ global }) => global)];
    definition.subcommands
      .filter(({ hidden }) => !hidden)
      .forEach((child, index) => {
        children.push(visit(child, `${id}.${index}`, globalsForChildren));
      });
    return node;
  };
  visit(root, '0', []);
  return nodes.map(compileTransitions);
}

function childEntries(node: CommandPath): readonly (readonly [string, CommandDefinition])[] {
  return node.children.flatMap(({ definition: child }) =>
    [child.name, ...child.aliases.filter(({ visible }) => visible).map(({ name }) => name)].map(
      (token) => [token, child] as const,
    )
  );
}

function childScanEntries(node: CommandPath): readonly (readonly [string, CommandPath])[] {
  const entries = node.children.flatMap((target) => {
    const child = target.definition;
    return [child.name, ...child.aliases.map(({ name }) => name)].map((token) => [token, target] as const);
  });
  if (!node.definition.inferSubcommands) {
    return uniqueBy(entries, ([token,]) => token);
  }
  const prefixes = new Map<string, Set<CommandPath>>();
  for (const [token, target,] of entries) {
    const characters = Array.from(token);
    for (let length = 1; length <= characters.length; length += 1) {
      const prefix = characters.slice(0, length).join('');
      const targets = prefixes.get(prefix) ?? new Set<CommandPath>();
      targets.add(target);
      prefixes.set(prefix, targets);
    }
  }
  const resolved = new Map<string, CommandPath>();
  for (const [prefix, targets,] of prefixes) {
    if (targets.size === 1) {
      resolved.set(prefix, [...targets][0] as CommandPath);
    }
  }
  for (const [token, target,] of entries) {
    resolved.set(token, target);
  }
  return [...resolved];
}

function encodeDelimiter(value: string | undefined): string {
  return value === undefined ? '-' : Buffer.from(value).toString('hex');
}

function valuePolicy(argument: ArgumentDefinition, tokens: readonly string[]) {
  const delimiter = argument.joinWith === undefined ? argument.valueDelimiter : undefined;
  const visible = !argument.hidden && argument.maxValues !== 0;
  const values = !visible || argument.sensitive ? [] : uniqueBy(parserCompletionCandidates(argument.parser), ({ value }) => value);
  const mode = values.length > 0
    ? ('static' as const)
    : visible
    ? (argument.completionHint ?? argument.parser?.completionHint)
    : undefined;
  return {
    tokens,
    visible,
    values,
    mode,
    ignoreCase: argument.parser?.ignoreCase === true,
    delimiterHex: encodeDelimiter(delimiter),
    terminatorHex: encodeDelimiter(argument.valueTerminator),
    maximum: argument.trailingVarArg ? -1 : (argument.maxValues ?? -1),
    allowHyphenValues: argument.allowHyphenValues,
    allowNegativeNumbers: argument.allowNegativeNumbers,
  };
}

// Hidden arguments and zero-arity options still own tokens during the scan.
function compileTransitions(node: CommandPath) {
  const named = node.arguments
    .filter((a) => a.kind !== 'positional')
    .map((argument) => ({
      tokens: argumentOptions(argument),
      argument,
    }));
  const options = named.flatMap(({ tokens, argument }) =>
    argument.kind !== 'option' || !tokens.length
      ? []
      : [
        {
          ...valuePolicy(argument, tokens),
          minValues: argument.minValues,
          requireEquals: argument.requireEquals,
          singleRaw: argument.repeatable && argument.maxValues === 1,
        },
      ]
  );
  const positionals = node.arguments
    .filter((a) => a.kind === 'positional')
    .map((argument, index) => ({
      ...valuePolicy(argument, [`@positional:${index}`]),
      index,
      literal: argument.literal,
      repeatable: argument.repeatable,
      trailingVarArg: argument.trailingVarArg,
    }));
  const builtin = builtinOptions(node.definition);
  const defaults = defaultOptions(node.definition, node.arguments);
  const children = childEntries(node);
  const defaultChild = node.children.find((child) => child.definition.name === node.definition.defaultSubcommand);
  const namedCandidates = [
    ...named.flatMap(({ tokens, argument }) => argument.hidden ? [] : tokens.map((value) => ({ value, description: argument.help }))),
    ...builtin,
  ];
  const childCandidates = children.map(([value, child,]) => ({ value, description: child.about }));
  const candidates = uniqueBy(
    [...namedCandidates, ...defaults, ...childCandidates].map(({ value, description }) => ({
      value,
      description: description ?? '',
    })),
    ({ value }) => value,
  );
  return {
    id: node.id,
    defaultId: defaultChild?.id,
    childCandidates,
    namedCandidates,
    defaults,
    candidates,
    routes: childScanEntries(node).map(([token, target,]) => [token, target.id] as const),
    bindings: named.map(({ tokens, argument }) => ({ tokens, kind: argument.kind === 'option' ? 'value' : 'switch' })),
    options,
    positionals,
    declaredTokens: named.flatMap(({ tokens }) => tokens),
    builtinTokens: builtin.map(({ value }) => value),
    valueTokens: options.flatMap((option) => (option.visible ? option.tokens : [])),
    completions: [...options, ...positionals].flatMap((item) => item.mode === undefined ? [] : [{ ...item, mode: item.mode }]),
    fileFallbacks: positionals
      .filter((item) => item.visible && item.mode === undefined)
      .map((item) => `${node.id}:${item.index}`),
    hasPositionals: positionals.some((item) => item.visible)
      || defaultChild?.arguments.some((a) => a.kind === 'positional' && !a.hidden) === true,
  };
}

export type CompletionNode = ReturnType<typeof compileTransitions>;

export function defaultSubcommandEntries(nodes: readonly CompletionNode[]) {
  return nodes.flatMap(({ id, defaultId }) => (defaultId === undefined ? [] : [[id, defaultId] as const]));
}

export function literalPositionalKeys(nodes: readonly CompletionNode[]) {
  return nodes.flatMap((node) => node.positionals.filter((item) => item.literal).map((item) => `${node.id}:${item.index}`));
}

function uniqueBy<Value>(values: readonly Value[], key: (value: Value) => string): readonly Value[] {
  return [...new Map(values.map((value) => [key(value), value])).values()];
}
