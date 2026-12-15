import { shellQuote } from '../quotes.js';
import {
  bourneDefaultRouting,
  bournePendingTransition,
} from '../templates.js';
import {
  defaultSubcommandEntries,
  literalPositionalKeys,
  type CompletionNode,
} from './model.js';

export function bourneScanReplacements(
  nodes: readonly CompletionNode[],
  shell: 'bash' | 'zsh',
): Readonly<Record<string, string>> {
  const entries = defaultSubcommandEntries(nodes);
  return {
    STATIC_VALUE_CASES: nodes
      .flatMap((node) =>
        node.completions.map((completion) => {
          const { tokens, mode, values, delimiterHex, ignoreCase } = completion;
          const pattern = casePatterns(node.id, tokens);
          const policy = `delimiter_hex=${shellQuote(delimiterHex)}; ignore_case=${Number(ignoreCase)}`;
          if (mode !== 'static') {
            return `    ${pattern}) hint=${shellQuote(mode)}; ${policy} ;;`;
          }
          const choices = values.map(({ value }) => shellQuote(value)).join(' ');
          if (shell === 'bash') {
            return `    ${pattern}) candidates=(${choices}); ${policy} ;;`;
          }
          const descriptions = values.map(({ description }) => shellQuote(description ?? '')).join(' ');
          return `    ${pattern}) values=(${choices}); descriptions=(${descriptions}); ${policy} ;;`;
        })
      )
      .join('\n'),
    TAKES_VALUE_CASES: nodes
      .flatMap((node) => {
        const tokens = node.valueTokens;
        return tokens.length === 0 ? [] : [`    ${casePatterns(node.id, tokens)}) return 0 ;;`];
      })
      .join('\n'),
    OPTION_SPEC_CASES: nodes
      .flatMap((node) =>
        node.options.map(
          (argument) => `    ${casePatterns(node.id, argument.tokens)}) printf '%s\\n' ${shellQuote(shellOptionSpec(argument))} ;;`,
        )
      )
      .join('\n'),
    POSITIONAL_SPEC_CASES: nodes
      .flatMap((node) =>
        node.positionals.map(
          (argument, index) => `    ${shellQuote(`${node.id}:${index}`)}) printf '%s\\n' ${shellQuote(shellPositionalSpec(argument))} ;;`,
        )
      )
      .join('\n'),
    LITERAL_POSITIONAL_CASES: literalPositionalKeys(nodes)
      .map((key) => `    ${shellQuote(key)}) return 0 ;;`)
      .join('\n'),
    DECLARED_OPTION_CASES: nodes
      .flatMap((node) => {
        const tokens = node.declaredTokens;
        return tokens.length === 0 ? [] : [`    ${casePatterns(node.id, tokens)}) return 0 ;;`];
      })
      .join('\n'),
    BUILTIN_OPTION_CASES: nodes
      .flatMap((node) => {
        const tokens = node.builtinTokens;
        return tokens.length === 0 ? [] : [`    ${casePatterns(node.id, tokens)}) return 0 ;;`];
      })
      .join('\n'),
    SUBCOMMAND_CASES: nodes
      .flatMap((node) =>
        node.routes.map(
          ([token, target,]) => `    ${shellQuote(`${node.id}:${token}`)}) printf '%s\\n' ${shellQuote(target)} ;;`,
        )
      )
      .join('\n'),

    ALLOWS_FILES_CASES: nodes
      .flatMap((node) => node.fileFallbacks.map((key) => `    ${shellQuote(key)}) return 0 ;;`))
      .join('\n'),
    HAS_DEFAULT_SUBCOMMANDS: entries.length === 0 ? '0' : '1',
    DEFAULT_ROUTING: entries.length === 0 ? '' : bourneDefaultRouting,
    PENDING_TRANSITION: bournePendingTransition,
    DEFAULT_SUBCOMMAND_CASES: entries
      .map(([id, child,]) => `    ${shellQuote(id)}) printf '%s\\n' ${shellQuote(child)} ;;`)
      .join('\n'),
  };
}

function shellOptionSpec(argument: CompletionNode['options'][number]): string {
  return [
    argument.minValues,
    argument.maximum,
    argument.requireEquals ? 1 : 0,
    argument.delimiterHex,
    argument.allowHyphenValues ? 1 : 0,
    argument.allowNegativeNumbers ? 1 : 0,
    argument.singleRaw ? 1 : 0,
    argument.terminatorHex,
  ].join('\t');
}

function shellPositionalSpec(argument: CompletionNode['positionals'][number]): string {
  return [
    argument.maximum,
    argument.delimiterHex,
    argument.allowHyphenValues ? 1 : 0,
    argument.allowNegativeNumbers ? 1 : 0,
    argument.repeatable ? 1 : 0,
    argument.terminatorHex,
    argument.trailingVarArg ? 1 : 0,
  ].join('\t');
}

function casePatterns(id: string, tokens: readonly string[]): string {
  return tokens.map((token) => shellQuote(`${id}:${token}`)).join('|');
}
