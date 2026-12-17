import {
  expect,
  test,
} from 'bun:test';

import {
  command,
  completionShells,
  option,
  parsers,
  positional,
} from '../../src';
import {
  generateCompletion,
  resolveDynamicCompletion,
  type CompletionShell,
} from '../../src/completion';

const cli = command('quoted', {
  args: [
    option('mode', parsers.enum(['fast mode', 'safe mode', 'O\'Reilly']), { short: 'm' }),
    positional('first', parsers.enum(['fast mode', 'safe mode'])),
    positional('second', parsers.enum(['next value', 'other value'])),
  ],
});

function runShell(commandName: string | readonly string[], script: string) {
  const result = Bun.spawnSync(typeof commandName === 'string' ? [commandName] : [...commandName], {
    stdin: Buffer.from(script),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function posixQuote(value: string): string {
  return '\'' + value.replaceAll('\'', '\'"\'"\'') + '\'';
}

function fishQuote(value: string): string {
  return '\'' + value.replaceAll('\\', '\\\\').replaceAll('\'', '\\\'') + '\'';
}

function powerShellQuote(value: string): string {
  return '\'' + value.replaceAll('\'', '\'\'') + '\'';
}

function values(stdout: string): string[] {
  return stdout
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => line.split('\t', 1)[0] ?? '')
    .sort();
}

function completeStatic(
  shell: CompletionShell,
  prefix: readonly string[],
  current: string,
): ReturnType<typeof runShell> {
  const script = generateCompletion(cli, shell);
  const words = ['quoted', ...prefix, current];
  if (shell === 'bash') {
    const line = words.map(posixQuote).join(' ');
    return runShell(
      ['bash', '--noprofile', '--norc', '-s', '--', ...words],
      [
        script,
        'COMP_LINE=' + posixQuote(line),
        'COMP_POINT=' + line.length,
        'COMP_WORDS=("$@")',
        'COMP_CWORD=$(($# - 1))',
        '_bun_clap_quoted',
        'printf "%s\\n" "${COMPREPLY[@]}"',
      ].join('\n'),
    );
  }
  if (shell === 'zsh') {
    return runShell(
      ['zsh', '-f', '-s', '--', ...words],
      [
        'compdef() { :; }',
        'compadd() {',
        '  local prefix="" candidate current="${words[CURRENT]}"',
        '  while (( $# )) && [[ "$1" != -- ]]; do',
        '    case "$1" in',
        '      -p) prefix="$2"; shift ;;',
        '      -d|-M) shift ;;',
        '    esac',
        '    shift',
        '  done',
        '  shift',
        '  for candidate in "$@"; do',
        '    [[ "$prefix$candidate" == "$current"* ]] && print -r -- "$prefix$candidate"',
        '  done',
        '}',
        script,
        'words=("$@")',
        'CURRENT=$#',
        'PREFIX=' + posixQuote(current),
        '_bun_clap_quoted',
      ].join('\n'),
    );
  }
  if (shell === 'fish') {
    const line = words.map(fishQuote).join(' ');
    return runShell(
      [
        'fish',
        '--no-config',
        '-c',
        [
          'set -g fish_complete_path',
          'complete -e -c quoted',
          script,
          'complete --do-complete ' + fishQuote(line),
        ].join('\n'),
      ],
      '',
    );
  }
  const line = ['quoted', ...words.slice(1).map(powerShellQuote)].join(' ');
  return runShell(
    [
      'pwsh',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        script,
        '$line=' + powerShellQuote(line),
        '(TabExpansion2 $line $line.Length).CompletionMatches | Select-Object -ExpandProperty CompletionText',
      ].join('\n'),
    ],
    '',
  );
}

test.skipIf(Bun.which('bash') === null)('Readline replaces only the text inside an open quote', async () => {
  const expected = await resolveDynamicCompletion(cli, ['--mode', 'fast ']);
  const result = runShell(
    ['bash', '--noprofile', '--norc'],
    `
${generateCompletion(cli, 'bash')}
COMP_WORDS=(quoted --mode "'fast ")
COMP_CWORD=2
_bun_clap_quoted quoted 'fast ' --mode
printf '%s\\n' "\${COMPREPLY[@]}"
COMP_WORDS=(quoted '--mode="fast ')
COMP_CWORD=1
_bun_clap_quoted quoted 'fast ' quoted
printf '%s\\n' "\${COMPREPLY[@]}"
`,
  );
  expect(result.stderr).toBe('');
  expect(result.exitCode).toBe(0);
  const matches = expected.candidates.map(({ value }) => value);
  expect(values(result.stdout)).toEqual([...matches, ...matches]);
});

const cases = [
  { name: 'option values with spaces', prefix: ['--mode'], current: 'fast ' },
  { name: 'option values with apostrophes', prefix: ['--mode'], current: 'O\'' },
  { name: 'quoted preceding positional values', prefix: ['fast mode'], current: 'next ' },
] as const;

for (const shell of completionShells) {
  const executable = shell === 'powershell' ? 'pwsh' : shell;
  const shellTest = test.skipIf(Bun.which(executable) === null);
  for (const completionCase of cases) {
    shellTest(
      shell + ' preserves ' + completionCase.name,
      async () => {
        const argv = [...completionCase.prefix, completionCase.current];
        const expected = (await resolveDynamicCompletion(cli, argv)).candidates.map(({ value }) => value).sort();
        const result = completeStatic(shell, completionCase.prefix, completionCase.current);
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        expect(values(result.stdout)).toEqual(expected);
      },
      { timeout: 20_000 },
    );
  }
}
