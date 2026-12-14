import type { CompletionShell } from './shell.js';
import bashWordsTemplate from './templates/bash-words.txt' with { type: 'text' };
import bashTemplate from './templates/bash.txt' with { type: 'text' };
import bourneDefaultTemplate from './templates/bourne-default.txt' with { type: 'text' };
import bournePendingTemplate from './templates/bourne-pending.txt' with { type: 'text' };
import bourneScanTemplate from './templates/bourne-scan.txt' with { type: 'text' };
import fishTemplate from './templates/fish.txt' with { type: 'text' };
import powerShellWordsTemplate from './templates/powershell-words.txt' with { type: 'text' };
import powerShellTemplate from './templates/powershell.txt' with { type: 'text' };
import zshTemplate from './templates/zsh.txt' with { type: 'text' };

const completionTemplates: Readonly<Record<CompletionShell, string>> = Object.freeze({
  bash: bashTemplate.replace('{{BOURNE_SCAN}}', () => bourneScanTemplate.trimEnd()),
  zsh: zshTemplate.replace('{{BOURNE_SCAN}}', () => bourneScanTemplate.trimEnd()),
  fish: fishTemplate,
  powershell: powerShellTemplate,
});

const blockTemplatePlaceholder = /^\{\{([A-Z_]+)\}\}\n/gm;
const templatePlaceholder = /\{\{([A-Z_]+)\}\}/g;

export const powerShellCompletionWords = powerShellWordsTemplate.replaceAll('\r\n', '\n').trimEnd();
export const bashCompletionWords = bashWordsTemplate.replaceAll('\r\n', '\n').trimEnd();
export const bourneDefaultRouting = bourneDefaultTemplate.replaceAll('\r\n', '\n').trimEnd();
export const bournePendingTransition = bournePendingTemplate.replaceAll('\r\n', '\n').trimEnd();

/**
 * Replaces generated completion sections in a shell template.
 *
 * @param {CompletionShell} shell - Target shell.
 * @param {Readonly<Record<string, string>>} replacements - Generated sections keyed by placeholder.
 * @returns {string} Shell template with sections inserted.
 */
export function renderTemplate(
  shell: CompletionShell,
  replacements: Readonly<Record<string, string>>,
): string {
  const replace = (placeholder: string, name: string): string => {
    return replacements[name] ?? placeholder;
  };
  const blocksRendered = completionTemplates[shell].replaceAll('\r\n', '\n').replace(
    blockTemplatePlaceholder,
    (placeholder, name: string) => {
      const replacement = replace(placeholder, name);
      return replacement.length === 0 ? '' : `${replacement}\n`;
    },
  );
  return blocksRendered.replace(templatePlaceholder, replace);
}
