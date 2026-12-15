import { powerShellQuote } from '../quotes.js';
import {
  powerShellCompletionWords,
  renderTemplate,
} from '../templates.js';
import {
  defaultSubcommandEntries,
  literalPositionalKeys,
  type CompletionNode,
} from './model.js';

export function generatePowerShell(nodes: readonly CompletionNode[], executable: string): string {
  const takesValueCases: string[] = [];
  const optionSpecCases: string[] = [];
  const positionalSpecCases: string[] = [];
  const declaredOptionCases: string[] = [];
  const builtinOptionCases: string[] = [];
  const subcommandCases: string[] = [];
  const valueModeCases: string[] = [];
  const staticValueCases: string[] = [];
  const candidateCases: string[] = [];
  const defaults = defaultSubcommandEntries(nodes);

  for (const node of nodes) {
    for (const token of node.valueTokens) {
      takesValueCases.push(`      ${powerShellQuote(`${node.id}:${token}`)} { return $true }`);
    }
    for (const argument of node.options) {
      for (const token of argument.tokens) {
        optionSpecCases.push(
          `      ${
            powerShellQuote(
              `${node.id}:${token}`,
            )
          } { return [pscustomobject]@{ Minimum = ${argument.minValues}; Maximum = ${argument.maximum}; RequireEquals = $${argument.requireEquals}; IgnoreCase = $${argument.ignoreCase}; DelimiterHex = ${
            powerShellQuote(
              argument.delimiterHex,
            )
          }; AllowHyphen = $${argument.allowHyphenValues}; AllowNegative = $${argument.allowNegativeNumbers}; SingleRaw = $${argument.singleRaw}; TerminatorHex = ${
            powerShellQuote(
              argument.terminatorHex,
            )
          } } }`,
        );
      }
    }
    for (const [index, argument,] of node.positionals.entries()) {
      positionalSpecCases.push(
        `      ${
          powerShellQuote(
            `${node.id}:${index}`,
          )
        } { return [pscustomobject]@{ Maximum = ${argument.maximum}; IgnoreCase = $${argument.ignoreCase}; DelimiterHex = ${
          powerShellQuote(
            argument.delimiterHex,
          )
        }; AllowHyphen = $${argument.allowHyphenValues}; AllowNegative = $${argument.allowNegativeNumbers}; Repeatable = $${argument.repeatable}; TerminatorHex = ${
          powerShellQuote(
            argument.terminatorHex,
          )
        }; Trailing = $${argument.trailingVarArg} } }`,
      );
    }
    const declared = node.declaredTokens;
    for (const token of declared) {
      declaredOptionCases.push(`      ${powerShellQuote(`${node.id}:${token}`)} { return $true }`);
    }
    const builtins = node.builtinTokens;
    for (const token of builtins) {
      builtinOptionCases.push(`      ${powerShellQuote(`${node.id}:${token}`)} { return $true }`);
    }
    for (const [token, target,] of node.routes) {
      subcommandCases.push(`      ${powerShellQuote(`${node.id}:${token}`)} { return ${powerShellQuote(target)} }`);
    }
    for (const completion of node.completions) {
      const { mode } = completion;
      for (const token of completion.tokens) {
        valueModeCases.push(`      ${powerShellQuote(`${node.id}:${token}`)} { return ${powerShellQuote(mode)} }`);
      }
      if (mode === 'static') {
        const values = completion.values
          .map(
            ({ value, description }) =>
              `[pscustomobject]@{ Value = ${powerShellQuote(value)}; Description = ${powerShellQuote(description ?? '')} }`,
          )
          .join(', ');
        for (const token of completion.tokens) {
          staticValueCases.push(`      ${powerShellQuote(`${node.id}:${token}`)} { return @(${values}) }`);
        }
      }
    }
    candidateCases.push(`      ${powerShellQuote(node.id)} {`);
    for (const candidate of node.candidates) {
      candidateCases.push(
        `        [pscustomobject]@{ Value = ${powerShellQuote(candidate.value)}; Description = ${powerShellQuote(candidate.description)} }`,
      );
    }
    candidateCases.push('      }');
  }

  return renderTemplate('powershell', {
    EXECUTABLE: executable,
    POWERSHELL_WORDS: powerShellCompletionWords,
    EXECUTABLE_QUOTED: powerShellQuote(executable),
    HAS_DEFAULT_SUBCOMMANDS: defaults.length === 0 ? '$false' : '$true',
    DEFAULT_SUBCOMMAND_CASES: defaults
      .map(([id, child,]) => `      ${powerShellQuote(id)} { return ${powerShellQuote(child)} }`)
      .join('\n'),
    TAKES_VALUE_CASES: takesValueCases.join('\n'),
    OPTION_SPEC_CASES: optionSpecCases.join('\n'),
    POSITIONAL_SPEC_CASES: positionalSpecCases.join('\n'),
    LITERAL_POSITIONAL_CASES: literalPositionalKeys(nodes)
      .map((key) => `      ${powerShellQuote(key)} { return $true }`)
      .join('\n'),
    DECLARED_OPTION_CASES: declaredOptionCases.join('\n'),
    BUILTIN_OPTION_CASES: builtinOptionCases.join('\n'),
    SUBCOMMAND_CASES: subcommandCases.join('\n'),
    VALUE_MODE_CASES: valueModeCases.join('\n'),
    STATIC_VALUE_CASES: staticValueCases.join('\n'),
    CANDIDATE_CASES: candidateCases.join('\n'),
    ALLOWS_FILES_CASES: nodes
      .flatMap((node) => node.fileFallbacks.map((key) => `      ${powerShellQuote(key)} { return $true }`))
      .join('\n'),
  });
}
