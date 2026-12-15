import {
  fishQuote,
  shellIdentifier,
} from '../quotes.js';
import { renderTemplate } from '../templates.js';
import {
  defaultSubcommandEntries,
  literalPositionalKeys,
  type CompletionNode,
} from './model.js';

export function generateFish(nodes: readonly CompletionNode[], executable: string): string {
  const name = `__bun_clap_${shellIdentifier(executable)}_context`;
  const commandPrefix = executable.includes('/')
    ? `complete -p ${fishQuote(executable)}`
    : `complete -c ${fishQuote(executable)}`;
  const registrations: string[] = [];
  const defaults = defaultSubcommandEntries(nodes);
  const routingNodes = defaults.length === 0 ? [] : nodes;

  for (const node of nodes) {
    const condition = fishQuote(`string match -q '${node.id}:*' (${name} named)`);
    const defaultCondition = fishQuote(`string match -q '${node.id}:*' (${name} default-options)`);
    for (
      const [group, predicate,] of [
        [node.namedCandidates, condition],
        [node.defaults, defaultCondition],
      ] as const
    ) {
      for (const { value, description } of group) {
        const spelling = value.startsWith('--') ? `-l ${fishQuote(value.slice(2))}` : `-s ${fishQuote(value.slice(1))}`;
        const help = description === undefined ? '' : ` -d ${fishQuote(description)}`;
        registrations.push(`${commandPrefix} -n ${predicate} ${spelling}${help}`);
      }
    }
    const disableFiles = node.hasPositionals ? '' : ' -f';
    for (const { value: token, description } of node.childCandidates) {
      registrations.push(
        `${commandPrefix}${disableFiles} -n ${condition} -a ${fishQuote(token)}${
          description === undefined ? '' : ` -d ${fishQuote(description)}`
        }`,
      );
    }
    for (const completion of node.completions) {
      const { tokens, values, delimiterHex, mode } = completion;
      const positional = 'index' in completion;
      const keys = positional
        ? [fishQuote(`${node.id}:${completion.index}`)]
        : tokens.map((token) => fishQuote(`value:${node.id}:${token}`));
      const valueCondition = fishQuote(`contains -- (${name}) ${keys.join(' ')}`);
      const positionalDelimiter = positional ? ` ${delimiterHex}` : '';
      if (mode === 'static') {
        const prefix = positional && delimiterHex === '-' ? '\'\'' : `(${name} prefix${positionalDelimiter})`;
        const choices = values.map(({ value, description }) => fishQuote(description === undefined ? value : `${value}\t${description}`));
        const candidates = fishQuote(`(${name}_values ${prefix} ${choices.join(' ')})`);
        registrations.push(`${commandPrefix} -f -n ${valueCondition} -a ${candidates}`);
      } else {
        const paths = fishQuote(`(${name} ${mode}${positionalDelimiter})`);
        registrations.push(`${commandPrefix} -f -n ${valueCondition} -a ${paths}`);
      }
    }
    registrations.push('');
  }

  return `${
    renderTemplate('fish', {
      EXECUTABLE: executable,
      NAME: name,
      HAS_DEFAULT_SUBCOMMANDS: defaults.length === 0 ? '0' : '1',
      DEFAULT_SUBCOMMAND_CASES: defaults
        .map(([id, child,]) => `        case ${fishQuote(id)}; echo ${fishQuote(child)}`)
        .join('\n'),
      SUBCOMMAND_TEST_CASES: nodes
        .flatMap((node) => node.routes.map(([token,]) => `        case ${fishQuote(`${node.id}:${token}`)}; return 0`))
        .join('\n'),
      OPTION_KIND_CASES: routingNodes
        .flatMap((node) => [
          ...node.builtinTokens.map((token) => `        case ${fishQuote(`${node.id}:${token}`)}; echo builtin`),
          ...node.bindings.flatMap(({ tokens, kind }) =>
            tokens.map((token) => `        case ${fishQuote(`${node.id}:${token}`)}; echo ${kind}`)
          ),
        ])
        .join('\n'),
      POSITIONAL_POLICY_CASES: routingNodes
        .flatMap((node) =>
          node.positionals.map(
            (argument, index) =>
              `        case ${fishQuote(`${node.id}:${index}`)}; echo ${argument.allowHyphenValues ? 1 : 0}${
                argument.allowNegativeNumbers ? 1 : 0
              }`,
          )
        )
        .join('\n'),
      OPTION_SPEC_CASES: nodes
        .flatMap((node) => {
          return node.options.flatMap((argument) => {
            const tokens = argument.tokens;
            return [
              `        case ${tokens.map((token) => fishQuote(`${node.id}:${token}`)).join(' ')}`,
              '            set new_option $option_word',
              `            set pending_min ${argument.minValues}`,
              `            set pending_max ${argument.maximum}`,
              `            set pending_require_equals ${argument.requireEquals ? 1 : 0}`,
              `            set pending_delimiter_hex ${fishQuote(argument.delimiterHex)}`,
              `            set pending_allow_hyphen ${argument.allowHyphenValues ? 1 : 0}`,
              `            set pending_allow_negative ${argument.allowNegativeNumbers ? 1 : 0}`,
              `            set pending_single_raw ${argument.singleRaw ? 1 : 0}`,
              `            set pending_terminator_hex ${fishQuote(argument.terminatorHex)}`,
            ];
          });
        })
        .join('\n'),
      SUBCOMMAND_CASES: nodes
        .flatMap((node) =>
          node.routes.flatMap(([token, target,]) => [
            `                case ${fishQuote(`${node.id}:${token}`)}`,
            `                    set context ${fishQuote(target)}`,
            '                    set positional_index 0',
            '                    set positional_remaining 0',
            '                    continue',
          ])
        )
        .join('\n'),
      POSITIONAL_SPEC_CASES: nodes
        .flatMap((node) =>
          node.positionals.flatMap((argument, index) => [
            `        case ${fishQuote(`${node.id}:${index}`)}`,
            `            set positional_remaining ${argument.maximum}`,
            `            set positional_delimiter_hex ${fishQuote(argument.delimiterHex)}`,
            `            set positional_allow_hyphen ${argument.allowHyphenValues ? 1 : 0}`,
            `            set positional_allow_negative ${argument.allowNegativeNumbers ? 1 : 0}`,
            `            set positional_repeatable ${argument.repeatable ? 1 : 0}`,
            `            set positional_terminator_hex ${fishQuote(argument.terminatorHex)}`,
            `            set positional_trailing ${argument.trailingVarArg ? 1 : 0}`,
          ])
        )
        .join('\n'),
      LITERAL_POSITIONAL_CASES: literalPositionalKeys(nodes)
        .flatMap((key) => [`        case ${fishQuote(key)}`, '            return 0'])
        .join('\n'),
      DECLARED_OPTION_CASES: nodes
        .flatMap((node) => {
          const tokens = node.declaredTokens;
          return tokens.length === 0
            ? []
            : [
              `                case ${tokens.map((token) => fishQuote(`${node.id}:${token}`)).join(' ')}`,
              '                    set declared_option 1',
            ];
        })
        .join('\n'),
      KNOWN_OPTION_CASES: nodes
        .flatMap((node) => {
          const tokens = node.declaredTokens;
          return tokens.length === 0
            ? []
            : [
              `                case ${tokens.map((token) => fishQuote(`${node.id}:${token}`)).join(' ')}`,
              '                    set known_cluster_option 1',
            ];
        })
        .join('\n'),
      BUILTIN_OPTION_CASES: nodes
        .flatMap((node) => {
          const tokens = node.builtinTokens;
          return tokens.length === 0
            ? []
            : [
              `                case ${tokens.map((token) => fishQuote(`${node.id}:${token}`)).join(' ')}`,
              '                    set declared_option 1',
            ];
        })
        .join('\n'),
      REGISTRATIONS: registrations.join('\n').trimEnd(),
    }).trimEnd()
  }\n`;
}
