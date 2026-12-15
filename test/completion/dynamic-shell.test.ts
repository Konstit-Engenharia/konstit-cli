import {
  expect,
  test,
} from 'bun:test';

import { cli } from '../../fixtures/completion';
import { completionShells } from '../../src';
import {
  generateCompletion,
  resolveDynamicCompletion,
  type CompletionShell,
} from '../../src/completion';

function complete(shell: CompletionShell): string[] {
  const script = generateCompletion(cli, shell, { executable: 'bun', dynamic: true });
  // Run the fixture as the user would. Only the word prefix up to the cursor
  // belongs to the request, even if more characters or options follow it.
  const line = 'bun fixtures/completion.ts -vmf';
  const command = {
    bash: [
      'bash',
      '--noprofile',
      '--norc',
      '-c',
      `${script}
COMP_LINE='${line}SUFFIX --verbose'
COMP_WORDS=($COMP_LINE)
COMP_CWORD=2
COMP_POINT=${line.length}
__konstit_cli_bun_dynamic bun -vmf
printf '%s\\n' "\${COMPREPLY[@]}"
`,
    ],
    zsh: [
      'zsh',
      '-f',
      '-c',
      `
compdef() { :; }
compadd() { shift 4; print -rl -- "$@" }
${script}
words=(${line}SUFFIX --verbose)
CURRENT=3
PREFIX=-vmf
__konstit_cli_bun_dynamic
`,
    ],
    // Fish's non-interactive completer places the cursor at the end of the input.
    fish: [
      'fish',
      '--no-config',
      '-c',
      `
set -g fish_complete_path
complete -e -c bun
${script}
complete --do-complete '${line}'
`,
    ],
    powershell: [
      'pwsh',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `${script}
(TabExpansion2 '${line}SUFFIX --verbose' ${line.length}).CompletionMatches | Select-Object -ExpandProperty CompletionText
`,
    ],
  }[shell];
  const result = Bun.spawnSync(command, { cwd: import.meta.dir + '/../..' });
  expect(result.stderr.toString()).toBe('');
  expect(result.exitCode).toBe(0);
  return result.stdout
    .toString()
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.split('\t', 1)[0] ?? '');
}

for (const shell of completionShells) {
  const executable = shell === 'powershell' ? 'pwsh' : shell;
  test.skipIf(Bun.which(executable) === null)(
    `${shell} dynamic completion resolves the active prefix`,
    async () => {
      const expected = await resolveDynamicCompletion(cli, ['-vmf', '--verbose'], { cursor: 0 });
      expect(complete(shell)).toEqual(expected.candidates.map(({ value }) => value));
    },
    20_000,
  );
}
