import type { CompletionNode } from './model.js';

import {
  shellIdentifier,
  shellQuote,
} from '../quotes.js';
import {
  bashCompletionWords,
  renderTemplate,
} from '../templates.js';
import { bourneScanReplacements } from './spec.js';

export function generateBash(nodes: readonly CompletionNode[], executable: string): string {
  const name = `_bun_clap_${shellIdentifier(executable)}`;
  return renderTemplate('bash', {
    BASH_WORDS: bashCompletionWords,
    EXECUTABLE: executable,
    EXECUTABLE_QUOTED: shellQuote(executable),
    NAME: name,
    ...bourneScanReplacements(nodes, 'bash'),
    CANDIDATE_CASES: nodes
      .map((node) => {
        const values = node.candidates.map(({ value }) => shellQuote(value));
        return `    ${shellQuote(node.id)}) printf '%s\\n' ${values.join(' ')} ;;`;
      })
      .join('\n'),
  });
}
