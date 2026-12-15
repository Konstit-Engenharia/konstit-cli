import type { CompletionNode } from './model.js';

import {
  shellIdentifier,
  shellQuote,
} from '../quotes.js';
import { renderTemplate } from '../templates.js';
import { bourneScanReplacements } from './spec.js';

export function generateZsh(nodes: readonly CompletionNode[], executable: string): string {
  const name = `_bun_clap_${shellIdentifier(executable)}`;
  const autoloadName = `_${executable.split('/').at(-1) ?? executable}`;
  return renderTemplate('zsh', {
    EXECUTABLE: executable,
    EXECUTABLE_QUOTED: shellQuote(executable),
    NAME: name,
    NAME_QUOTED: shellQuote(name),
    AUTOLOAD_NAME_QUOTED: shellQuote(autoloadName),
    ...bourneScanReplacements(nodes, 'zsh'),
    CANDIDATE_CASES: nodes
      .map((node) => {
        const values = node.candidates.map(({ value }) => shellQuote(value));
        return `    ${shellQuote(node.id)}) reply=(${values.join(' ')}) ;;`;
      })
      .join('\n'),
  });
}
