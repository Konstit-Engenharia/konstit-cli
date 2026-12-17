import {
  describe,
  expect,
  test,
} from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  command,
  completionShells,
  flag,
  isCompletionShell,
  option,
  parsers,
  positional,
} from '../../src';
import {
  dynamicCompletionEnvironment,
  generateCompletion,
  resolveDynamicCompletion,
  type CompletionShell,
} from '../../src/completion';

const cli = command('demo', {
  version: '1.0.0',
  args: [
    option('mode', parsers.enum(['dev', 'prod']), { short: 'm' }),
    option('config', parsers.string, { valueHint: 'file' }),
    flag('verbose', { short: 'v' }),
    positional('output', parsers.string, { valueHint: 'directory' }),
    option('secret', parsers.string, { hide: true }),
  ],
  subcommands: [
    command('run', {
      about: 'Run the application',
      args: [option('target', parsers.enum(['web', 'server']))],
    }),
    command('internal', {
      hide: true,
      args: [flag('unsafe')],
    }),
  ],
});

const bash = Bun.which('bash');
const zsh = Bun.which('zsh');
const bashTest = test.skipIf(bash === null);
const zshTest = test.skipIf(zsh === null);

describe('completion generation', () => {
  test('supports the common shell set', () => {
    expect(completionShells).toEqual(['bash', 'zsh', 'fish', 'powershell']);
    expect(isCompletionShell('bash')).toBe(true);
    expect(isCompletionShell('nu')).toBe(false);

    for (const shell of completionShells) {
      const script = generateCompletion(cli, shell);
      expect(script.endsWith('\n')).toBe(true);
      expect(script).toContain('demo');
      expect(script).toContain('--mode');
      expect(script).toContain('dev');
      expect(script).toContain('run');
      expect(script).toContain('--target');
      expect(script).toContain('--secret');
      expect(script).not.toContain('internal');
    }
  });

  test('provides a standalone function and executable override', () => {
    const direct = generateCompletion(cli, 'bash', { executable: 'demo-cli' });
    expect(direct).toContain('complete -F _bun_clap_demo_cli \'demo-cli\'');
  });

  test('includes inherited globals and visible subcommand aliases', () => {
    const globalCli = command('tool', {
      args: [flag('verbose', { global: true })],
      subcommands: [
        command('serve', {
          visibleAliases: ['server'],
          aliases: ['s'],
        }),
      ],
    });
    const script = generateCompletion(globalCli, 'bash');
    expect(script).toContain('--verbose');
    expect(script).toContain('server');
    expect(script).not.toContain('\'s\'');
  });

  test('rejects invalid runtime shell and executable input', () => {
    expect(() => generateCompletion(cli, 'nu' as 'bash')).toThrow('Unsupported');
    expect(() => generateCompletion(cli, 'bash', { executable: '-bad' })).toThrow('Invalid completion executable');
  });

  test('keeps parser completion metadata immutable', () => {
    const parser = parsers.enum(['one', 'two']);
    expect(parser.completions).toEqual(['one', 'two']);
    expect(Object.isFrozen(parser.completions)).toBe(true);
    expect(parsers.boolean.completions).toEqual(['true', 'false']);
  });

  test('generates opt-in dynamic scripts for every supported shell', () => {
    for (const shell of completionShells) {
      const script = generateCompletion(cli, shell, { dynamic: true });
      expect(script).toContain(dynamicCompletionEnvironment);
      expect(script).not.toContain('--mode');
    }
    const fishScript = generateCompletion(cli, 'fish', { dynamic: true });
    expect(fishScript).toContain(`${dynamicCompletionEnvironment}=1 command 'demo'`);
    expect(fishScript).not.toContain(`env ${dynamicCompletionEnvironment}=1 command`);
  });

  bashTest('Bash dynamic output has valid syntax', () => {
    expect(checkSyntax('bash', generateCompletion(cli, 'bash', { dynamic: true })).exitCode).toBe(0);
  });

  zshTest('Zsh dynamic output has valid syntax', () => {
    expect(checkSyntax('zsh', generateCompletion(cli, 'zsh', { dynamic: true })).exitCode).toBe(0);
  });

  test('writes dynamic provider candidates through the shell protocol', async () => {
    const dynamicCli = command('packages', {
      args: [
        option('package', parsers.string, {
          complete: async () => ['react', 'redis', 'vue'],
        }),
      ],
    });
    let output = '';
    expect(
      await withDynamicCompletion(() =>
        dynamicCli.run({
          argv: ['--package', 're'],
          stdout: (text) => {
            output += text;
          },
        })
      ),
    ).toBe(0);
    expect(output).toBe('7265616374\t\n7265646973\t\n');
  });

  bashTest('Bash dynamic scripts forward the incomplete argv', () => {
    const script = `${generateCompletion(cli, 'bash', { dynamic: true })}
demo() {
  [[ "$KONSTIT_CLI_COMPLETE" == 1 ]] || return 1
  local value
  for value in "$@"; do printf '%s\\t%s\n' "$(printf '%s' "$value" | xxd -p)" ''; done
}
COMP_WORDS=(demo run --target we)
COMP_CWORD=3
__konstit_cli_demo_dynamic
printf 'DYNAMIC:%s\n' "\${COMPREPLY[*]}"
`;
    const result = runShell('bash', script);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('DYNAMIC:run --target we');
  });

  bashTest('Bash rejoins split words and returns only the text Readline replaces', () => {
    const result = runShell(
      'bash',
      `${generateCompletion(cli, 'bash')}
COMP_LINE='demo --mode=prX --verbose'
COMP_POINT=14
COMP_WORDS=(demo --mode = prX --verbose)
COMP_CWORD=3
_bun_clap_demo demo pr =
printf '%s\\n' "\${COMPREPLY[@]}"
`,
    );
    expect(result.stderr).toBe('');
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe('prod');
  });

  bashTest('rejoins adjacent Bash word breaks and replaces only the current component', () => {
    const result = runShell(
      'bash',
      `${generateCompletion(cli, 'bash', { dynamic: true })}
demo() {
  [[ "$#" == 2 && "$1" == "--mode=dev" && "$2" == "--pair=x:y" ]] || return 1
  printf '%s\\t\\n' "$(printf '%s' '--pair=x:yes' | xxd -p)"
}
COMP_LINE='demo --mode=dev --pair=x:y'
COMP_WORDS=(demo --mode = dev --pair = x : y)
COMP_CWORD=8
__konstit_cli_demo_dynamic demo y :
printf 'DYNAMIC:%s\\n' "\${COMPREPLY[*]}"
`,
    );
    expect(result.stdout).toContain('DYNAMIC:yes');
  });

  test.skipIf(Bun.which('pwsh') === null)(
    'PowerShell completes only the last item in a comma-separated token',
    () => {
      const result = runShell(
        [
          'pwsh',
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
function Register-ArgumentCompleter {
  param([switch]$Native, [string]$CommandName, [scriptblock]$ScriptBlock)
  $script:completer = $ScriptBlock
}
function demo {
  if ($args.Count -ne 2 -or $args[0] -ne '--transform' -or $args[1] -notin @('1,2=trim,u', '1,2=trim,')) { return }
  "${Buffer.from('1,2=trim,upper').toString('hex')}\t"
}
${generateCompletion(cli, 'powershell', { dynamic: true })}
foreach ($current in @('u', '')) {
  $line = 'demo --transform 1,2=trim,' + $current
  $tokens = $null
  $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseInput($line, [ref]$tokens, [ref]$errors)
  & $script:completer $current $ast.EndBlock.Statements[0].PipelineElements[0] $line.Length | Select-Object -ExpandProperty CompletionText
}
`,
        ],
        '',
      );
      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim().split(/\r?\n/)).toEqual(['upper', 'upper']);
    },
    20_000,
  );

  test('preserves dynamic descriptions in shell protocols', async () => {
    const described = command('packages', {
      args: [
        option('package', parsers.string, {
          complete: () => [{ value: 'react', description: 'UI library' }],
        }),
      ],
    });
    let output = '';
    await withDynamicCompletion(() =>
      described.run({
        argv: ['--package', ''],
        stdout: (text) => {
          output += text;
        },
      })
    );
    expect(output).toBe('7265616374\t5549206c696272617279\n');

    expect(generateCompletion(described, 'zsh', { dynamic: true })).toContain('compadd -Q -d descriptions');
    expect(generateCompletion(described, 'fish', { dynamic: true })).toContain('printf \'%s\\t%s\\n\'');
    expect(generateCompletion(described, 'powershell', { dynamic: true })).toContain('\'ParameterValue\', $description');
  });
});

describe('generated shell scripts', () => {
  bashTest('Bash output has valid syntax', () => {
    const result = checkSyntax('bash', generateCompletion(cli, 'bash'));
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
  });

  bashTest('Bash completes option values, inline values, and nested options', () => {
    const script = `${generateCompletion(cli, 'bash')}
COMP_WORDS=(demo --mode "")
COMP_CWORD=2
_bun_clap_demo
printf 'VALUES:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(demo --mode=d)
COMP_CWORD=1
_bun_clap_demo
printf 'INLINE:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(demo run --t)
COMP_CWORD=2
_bun_clap_demo
printf 'NESTED:%s\n' "\${COMPREPLY[*]}"
`;
    const result = runShell('bash', script);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('VALUES:dev prod');
    expect(result.stdout).toContain('INLINE:--mode=dev');
    expect(result.stdout).toContain('NESTED:--target');
  });

  bashTest('Bash tracks multi-value options, require-equals, and positional indexes', () => {
    const arityCli = command('arity', {
      args: [
        option('pair', parsers.enum(['first', 'second']), { numArgs: 2 }),
        option('equal', parsers.enum(['dev', 'prod']), { requireEquals: true }),
        positional('source', parsers.enum(['alpha'])),
        positional('target', parsers.enum(['beta'])),
      ],
    });
    const script = `${generateCompletion(arityCli, 'bash')}
COMP_WORDS=(arity --pair first s)
COMP_CWORD=3
_bun_clap_arity
printf 'PAIR:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(arity --pair first second "")
COMP_CWORD=4
_bun_clap_arity
printf 'AFTER_PAIR:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(arity --equal "")
COMP_CWORD=2
_bun_clap_arity
printf 'REQUIRE_EQUALS:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(arity --equal=d)
COMP_CWORD=1
_bun_clap_arity
printf 'INLINE_EQUALS:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(arity alpha "")
COMP_CWORD=2
_bun_clap_arity
printf 'SECOND_POSITIONAL:%s\n' "\${COMPREPLY[*]}"
`;
    const result = runShell('bash', script);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('PAIR:second');
    expect(result.stdout).toContain('AFTER_PAIR:alpha');
    expect(result.stdout).toContain('REQUIRE_EQUALS:alpha');
    expect(result.stdout).toContain('INLINE_EQUALS:--equal=dev');
    expect(result.stdout).toContain('SECOND_POSITIONAL:beta');
    expect(result.stdout).not.toContain('SECOND_POSITIONAL:alpha');
  });

  bashTest('Bash scans delimited, attached, ranged, and unbounded option values', () => {
    const scannerCli = command('scanner', {
      args: [
        flag('verbose', { short: 'v' }),
        option('pair', parsers.enum(['first', 'second']), {
          short: 'p',
          numArgs: 2,
          valueDelimiter: ',',
        }),
        option('range', parsers.enum(['first', 'second']), {
          numArgs: { min: 1, max: 2 },
        }),
        option('many', parsers.enum(['first', 'second']), {
          numArgs: { min: 1 },
        }),
        flag('force'),
        positional('target', parsers.enum(['alpha'])),
      ],
      subcommands: [command('run', { args: [flag('child-force')] })],
    });
    const script = `${generateCompletion(scannerCli, 'bash')}
COMP_WORDS=(scanner --pair=first,second "")
COMP_CWORD=2
_bun_clap_scanner
printf 'DELIMITED:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(scanner -pfirst s)
COMP_CWORD=2
_bun_clap_scanner
printf 'SHORT_ATTACHED:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(scanner -vpfirst s)
COMP_CWORD=2
_bun_clap_scanner
printf 'SHORT_CLUSTER:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(scanner -vpse)
COMP_CWORD=1
_bun_clap_scanner
printf 'CURRENT_CLUSTER:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(scanner --range first --h)
COMP_CWORD=3
_bun_clap_scanner
printf 'RANGE_OPTION_STOP:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(scanner --range first run --c)
COMP_CWORD=4
_bun_clap_scanner
printf 'RANGE_SUBCOMMAND_STOP:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(scanner --many first --f)
COMP_CWORD=3
_bun_clap_scanner
printf 'UNBOUNDED_OPTION_STOP:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(scanner --many first run --c)
COMP_CWORD=4
_bun_clap_scanner
printf 'UNBOUNDED_SUBCOMMAND_STOP:%s\n' "\${COMPREPLY[*]}"
`;
    const result = runShell('bash', script);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('DELIMITED:alpha');
    expect(result.stdout).toContain('SHORT_ATTACHED:second');
    expect(result.stdout).toContain('SHORT_CLUSTER:second');
    expect(result.stdout).toContain('CURRENT_CLUSTER:-vpsecond');
    expect(result.stdout).toContain('RANGE_OPTION_STOP:--help');
    expect(result.stdout).toContain('RANGE_SUBCOMMAND_STOP:--child-force');
    expect(result.stdout).toContain('UNBOUNDED_OPTION_STOP:--force');
    expect(result.stdout).toContain('UNBOUNDED_SUBCOMMAND_STOP:--child-force');
  });

  bashTest('Bash matches positional token policy, logical arity, and inferred commands', () => {
    const positionalCli = command('positionals', {
      args: [
        positional('literal', parsers.enum(['--literal']), {
          allowHyphenValues: true,
        }),
        positional('target', parsers.enum(['beta'])),
        flag('known'),
      ],
    });
    const positionalScript = `${generateCompletion(positionalCli, 'bash')}
COMP_WORDS=(positionals --literal "")
COMP_CWORD=2
_bun_clap_positionals
printf 'HYPHEN_PRIOR:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(positionals --literal)
COMP_CWORD=1
_bun_clap_positionals
printf 'HYPHEN_CURRENT:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(positionals --known "")
COMP_CWORD=2
_bun_clap_positionals
printf 'DECLARED_OPTION:%s\n' "\${COMPREPLY[*]}"
`;
    const positionalResult = runShell('bash', positionalScript);
    expect(positionalResult.exitCode).toBe(0);
    expect(positionalResult.stdout).toContain('HYPHEN_PRIOR:beta');
    expect(positionalResult.stdout).toContain('HYPHEN_CURRENT:--literal');
    expect(positionalResult.stdout).toContain('DECLARED_OPTION:--literal');

    const logicalCli = command('logical', {
      args: [
        positional('pair', parsers.enum(['first', 'second']), {
          numArgs: 2,
          valueDelimiter: ',',
        }),
        positional('target', parsers.enum(['beta'])),
      ],
    });
    const logicalScript = `${generateCompletion(logicalCli, 'bash')}
COMP_WORDS=(logical first,second "")
COMP_CWORD=2
_bun_clap_logical
printf 'POSITIONAL_DELIMITER:%s\n' "\${COMPREPLY[*]}"
`;
    const logicalResult = runShell('bash', logicalScript);
    expect(logicalResult.exitCode).toBe(0);
    expect(logicalResult.stdout).toContain('POSITIONAL_DELIMITER:beta');

    const inferredCli = command('tool', {
      inferSubcommands: true,
      args: [option('values', parsers.string, { numArgs: { min: 1, max: 3 } })],
      subcommands: [command('status', { args: [flag('child')] })],
    });
    const inferredScript = `${generateCompletion(inferredCli, 'bash')}
COMP_WORDS=(tool --values one sta --c)
COMP_CWORD=4
_bun_clap_tool
printf 'INFERRED_STOP:%s\n' "\${COMPREPLY[*]}"
`;
    const inferredResult = runShell('bash', inferredScript);
    expect(inferredResult.exitCode).toBe(0);
    expect(inferredResult.stdout).toContain('INFERRED_STOP:--child');
  });

  bashTest('Bash matches exact inference, repeatable positionals, and terminators', () => {
    const inferredCli = command('exact', {
      inferSubcommands: true,
      args: [option('values', parsers.string, { numArgs: { min: 1, max: 3 } })],
      subcommands: [command('foo', { args: [flag('exact-child')] }), command('foobar', { args: [flag('long-child')] })],
    });
    const inferredScript = `${generateCompletion(inferredCli, 'bash')}
COMP_WORDS=(exact --values one foo --e)
COMP_CWORD=4
_bun_clap_exact
printf 'EXACT_INFERENCE:%s\n' "\${COMPREPLY[*]}"
`;
    const inferredResult = runShell('bash', inferredScript);
    expect(inferredResult.exitCode).toBe(0);
    expect(inferredResult.stdout).toContain('EXACT_INFERENCE:--exact-child');
    expect(inferredResult.stdout).not.toContain('--long-child');

    const repeatCli = command('repeat', {
      args: [
        positional('items', parsers.enum(['one', 'two']), {
          numArgs: 2,
          repeatable: true,
        }),
      ],
    });
    const repeatScript = `${generateCompletion(repeatCli, 'bash')}
COMP_WORDS=(repeat one two "")
COMP_CWORD=3
_bun_clap_repeat
printf 'REPEATABLE:%s\n' "\${COMPREPLY[*]}"
`;
    const repeatResult = runShell('bash', repeatScript);
    expect(repeatResult.exitCode).toBe(0);
    expect(repeatResult.stdout).toContain('REPEATABLE:one two');

    const terminatorCli = command('terminator', {
      args: [
        positional('items', parsers.string, {
          numArgs: { min: 1, max: 3 },
          valueTerminator: ';',
        }),
        positional('target', parsers.enum(['beta'])),
      ],
    });
    const terminatorScript = `${generateCompletion(terminatorCli, 'bash')}
COMP_WORDS=(terminator one ';' "")
COMP_CWORD=3
_bun_clap_terminator
printf 'TERMINATOR:%s\n' "\${COMPREPLY[*]}"
`;
    const terminatorResult = runShell('bash', terminatorScript);
    expect(terminatorResult.exitCode).toBe(0);
    expect(terminatorResult.stdout).toContain('TERMINATOR:beta');
  });

  bashTest('Bash parses hidden arguments and exact built-ins without displaying them', () => {
    const hiddenCli = command('hidden', {
      args: [
        option('secret', parsers.string, { numArgs: 2, hide: true }),
        positional('internal', parsers.string, { hide: true }),
        positional('target', parsers.enum(['beta'])),
      ],
    });
    const hiddenScript = `${generateCompletion(hiddenCli, 'bash')}
COMP_WORDS=(hidden --s)
COMP_CWORD=1
_bun_clap_hidden
printf 'HIDDEN_CANDIDATE:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(hidden --secret one two internal "")
COMP_CWORD=5
_bun_clap_hidden
printf 'HIDDEN_PARSE:%s\n' "\${COMPREPLY[*]}"
`;
    const hiddenResult = runShell('bash', hiddenScript);
    expect(hiddenResult.exitCode).toBe(0);
    expect(hiddenResult.stdout).toContain('HIDDEN_CANDIDATE:\n');
    expect(hiddenResult.stdout).toContain('HIDDEN_PARSE:beta');
    expect(generateCompletion(hiddenCli, 'zsh')).toContain('0:1');
    const hiddenFish = generateCompletion(hiddenCli, 'fish');
    expect(hiddenFish).toContain('\'0:1\'');
    expect(hiddenFish).not.toContain('-l \'secret\'');
    const hiddenPowerShell = generateCompletion(hiddenCli, 'powershell');
    expect(hiddenPowerShell).toContain('\'0:1\'');
    expect(hiddenPowerShell).not.toContain('Value = \'--secret\'');

    const builtinCli = command('builtin', {
      version: '1.0.0',
      args: [
        positional('literal', parsers.enum(['--help=x', '--version=x', '-hx', '-Vx']), { allowHyphenValues: true }),
        positional('target', parsers.enum(['beta'])),
      ],
    });
    const builtinScript = `${generateCompletion(builtinCli, 'bash')}
for token in --help=x --version=x -hx -Vx; do
  COMP_WORDS=(builtin "$token" "")
  COMP_CWORD=2
  _bun_clap_builtin
  printf 'SUFFIXED_BUILTIN:%s:%s\n' "$token" "\${COMPREPLY[*]}"
done
COMP_WORDS=(builtin --help "")
COMP_CWORD=2
_bun_clap_builtin
printf 'EXACT_BUILTIN:%s\n' "\${COMPREPLY[*]}"
COMP_WORDS=(builtin -- --h)
COMP_CWORD=2
_bun_clap_builtin
printf 'AFTER_TERMINATOR:%s\n' "\${COMPREPLY[*]}"
`;
    const builtinResult = runShell('bash', builtinScript);
    expect(builtinResult.exitCode).toBe(0);
    for (const token of ['--help=x', '--version=x', '-hx', '-Vx']) {
      expect(builtinResult.stdout).toContain(`SUFFIXED_BUILTIN:${token}:beta`);
    }
    expect(builtinResult.stdout).toContain('EXACT_BUILTIN:--help=x --version=x -hx -Vx');
    expect(builtinResult.stdout).toContain('AFTER_TERMINATOR:--help=x');
  });

  test('encodes control delimiters in static shell metadata', () => {
    const tab = command('tab', {
      args: [option('value', parsers.string, { valueDelimiter: '\t' })],
    });
    const newline = command('newline', {
      args: [option('value', parsers.string, { valueDelimiter: '\n' })],
    });
    const nul = command('nul', {
      args: [option('value', parsers.string, { valueDelimiter: '\0' })],
    });
    for (const shell of completionShells) {
      expect(generateCompletion(tab, shell)).not.toContain('\t1\t\t0');
      expect(generateCompletion(newline, shell)).not.toContain('\n1\n\n0');
      expect(generateCompletion(nul, shell)).not.toContain('\0');
    }
    expect(generateCompletion(tab, 'bash')).toContain('\t09\t');
    expect(generateCompletion(newline, 'bash')).toContain('\t0a\t');
    expect(generateCompletion(nul, 'bash')).toContain('\t00\t');
  });

  zshTest('Zsh output has valid syntax', () => {
    const result = checkSyntax('zsh', generateCompletion(cli, 'zsh'));
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
  });

  const defaultCli = command('argv-state', {
    defaultSubcommand: 'run',
    inferSubcommands: true,
    args: [option('profile', parsers.string, { global: true }), flag('verbose', { short: 'v', global: true })],
    subcommands: [
      command('run', {
        args: [
          option('mode', parsers.enum(['json', 'text']), { short: 'm', describe: 'Output mode' }),
          positional('destination', parsers.enum(['north', 'south'])),
        ],
      }),
      command('status', { args: [flag('summary')] }),
    ],
  });

  const nestedDefaultCli = command('argv-state', {
    defaultSubcommand: 'group',
    subcommands: [
      command('group', {
        defaultSubcommand: 'run',
        subcommands: [command('run', { args: [option('target', parsers.enum(['release', 'debug']))] })],
      }),
    ],
  });

  const positionalBeforeDefaultCli = command('argv-state', {
    defaultSubcommand: 'run',
    args: [positional('input', parsers.enum(['--location']), { allowHyphenValues: true })],
    subcommands: [command('run', { args: [flag('launch')] })],
  });

  const optionTerminatorCli = command('argv-state', {
    args: [
      option('values', parsers.enum(['one', 'two']), {
        short: 'v',
        numArgs: { min: 1 },
        valueTerminator: 'END',
      }),
      positional('target', parsers.enum(['next'])),
      positional('final', parsers.enum(['final'])),
    ],
  });
  const pendingChildCli = command('argv-state', {
    args: [option('values', parsers.string, { numArgs: { min: 0, max: 2 } })],
    subcommands: [command('run', { args: [flag('child-force')] })],
  });
  const positionalTerminatorCli = command('argv-state', {
    args: [
      positional('revisions', parsers.enum(['HEAD', 'HEAD~1']), {
        numArgs: { min: 0, max: 2 },
        valueTerminator: '--',
      }),
      positional('paths', parsers.enum(['src/']), { trailingVarArg: true }),
    ],
  });
  const trailingPositionalCli = command('argv-state', {
    subcommands: [
      command('delegate', {
        args: [positional('rest', parsers.enum(['payload', 'run', 'tail']), { trailingVarArg: true })],
        subcommands: [
          command('run', {
            args: [positional('child', parsers.enum(['child']))],
          }),
        ],
      }),
    ],
  });
  const literalPositionalCli = command('argv-state', {
    args: [
      option('config', parsers.enum(['wrapper']), { short: 'c' }),
      positional('program'),
      positional('args', parsers.enum(['--config-delegate', 'payload']), { trailingVarArg: true, literal: true }),
    ],
  });
  const scalarPositionalCli = command('argv-state', {
    args: [
      positional('path', parsers.enum(['first', 'payload']), {
        trailingVarArg: true,
        literal: true,
        joinWith: ' ',
        output: 'scalar',
      }),
    ],
  });
  const optionAliasCli = command('argv-state', {
    args: [option('output', parsers.enum(['report.csv']), { aliases: ['destination'] })],
  });
  const staticStateCli = command('argv-state', {
    args: [
      option('check', parsers.string, {
        short: 'c',
        aliases: ['verify'],
        numArgs: 0,
      }),
      flag('verbose', { short: 'v' }),
      option('target', parsers.enum(['web', 'server']), {
        short: 't',
        numArgs: { min: 0, max: 1 },
      }),
      option('hidden', parsers.string, {
        short: 'x',
        aliases: ['concealed'],
        hide: true,
      }),
      positional('first', parsers.enum(['start'])),
      positional('second', parsers.enum(['next'])),
    ],
  });

  for (const shell of completionShells) {
    const executable = shell === 'powershell' ? 'pwsh' : shell;
    const shellTest = test.skipIf(Bun.which(executable) === null);
    const implicitDefaultScript = generateCompletion(defaultCli, shell);
    shellTest(
      `${shell} completes options, values, and positionals for an implicit default subcommand`,
      () => {
        const complete = (prefix: readonly string[], current: string) => {
          const result = completeStaticShell(shell, implicitDefaultScript, prefix, current);
          expect(result.stderr).toBe('');
          expect(result.exitCode).toBe(0);
          return result.stdout
            .trim()
            .split(/\r?\n/u)
            .map((line) => line.split('\t', 1)[0]);
        };
        expect(complete([], '--mo')).toContain('--mode');
        expect(complete(['--profile', 'status'], '--mo')).toContain('--mode');
        expect(complete(['--mode'], 'j')).toContain('json');
        expect(complete(['-vm'], 'j')).toContain('json');
        expect(complete([], '--mode=j')).toContain('--mode=json');
        expect(complete([], 'n')).toContain('north');
        expect(complete(['--'], 's')).toEqual(['south']);
        expect(complete([], 'st')).toContain('status');
        const explicit = complete(['st'], '--s');
        expect(explicit).toContain('--summary');
        expect(explicit).not.toContain('--mode');
        const nested = completeStaticShell(shell, generateCompletion(nestedDefaultCli, shell), ['--target'], 'rel');
        expect(nested.stderr).toBe('');
        expect(nested.exitCode).toBe(0);
        expect(nested.stdout.trim()).toBe('release');
        const parentPositional = completeStaticShell(
          shell,
          generateCompletion(positionalBeforeDefaultCli, shell),
          [],
          '--l',
        );
        expect(parentPositional.stderr).toBe('');
        expect(parentPositional.exitCode).toBe(0);
        expect(parentPositional.stdout).not.toContain('--launch');
      },
      { timeout: 20_000 },
    );
    shellTest(
      `${shell} completes option aliases and their values`,
      () => {
        const script = generateCompletion(optionAliasCli, shell);
        const names = completeStaticShell(shell, script, [], '--dest');
        expect(names.stderr).toBe('');
        expect(names.exitCode).toBe(0);
        expect(names.stdout.trim().split(/\r?\n/)).toContain('--destination');
        const values = completeStaticShell(shell, script, ['--destination'], 'rep');
        expect(values.stderr).toBe('');
        expect(values.exitCode).toBe(0);
        expect(values.stdout.trim()).toBe('report.csv');
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} consumes the option terminator and advances to the next positional`,
      () => {
        const script = generateCompletion(optionTerminatorCli, shell);
        for (const optionWords of [['--values', 'one'], ['--values=one'], ['-vone']]) {
          const result = completeStaticShell(shell, script, [...optionWords, 'END', 'next']);
          expect(result.stderr).toBe('');
          expect(result.exitCode).toBe(0);
          expect(result.stdout.trim()).toBe('final');
        }
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} hands an optional pending option value to a child command`,
      () => {
        const result = completeStaticShell(
          shell,
          generateCompletion(pendingChildCli, shell),
          ['--values', 'run'],
          '--c',
        );
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe('--child-force');
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} advances a positional with a double-dash value terminator`,
      () => {
        const script = generateCompletion(positionalTerminatorCli, shell);
        for (const revisions of [[], ['HEAD'], ['HEAD', 'HEAD~1']]) {
          const result = completeStaticShell(shell, script, [...revisions, '--']);
          expect(result.stderr).toBe('');
          expect(result.exitCode).toBe(0);
          expect(result.stdout.trim()).toBe('src/');
        }
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} treats subcommand names as values after a trailing positional starts`,
      () => {
        const script = generateCompletion(trailingPositionalCli, shell);
        const result = completeStaticShell(shell, script, ['delegate', 'payload', 'run']);
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim().split(/\r?\n/).sort()).toEqual(['payload', 'run', 'tail']);
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} completes a literal trailing positional before recognizing the first flag`,
      () => {
        const script = generateCompletion(literalPositionalCli, shell);
        const first = completeStaticShell(shell, script, ['node'], '--con');
        expect(first.stderr).toBe('');
        expect(first.exitCode).toBe(0);
        const firstCandidates = first.stdout.trim().split(/\r?\n/);
        expect(firstCandidates).toContain('--config-delegate');
        expect(firstCandidates).not.toContain('--config');

        const remaining = completeStaticShell(shell, script, ['node', '--config']);
        expect(remaining.stderr).toBe('');
        expect(remaining.exitCode).toBe(0);
        expect(remaining.stdout.trim().split(/\r?\n/).sort()).toEqual(['--config-delegate', 'payload']);
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} keeps completing a scalar joined positional after the first token`,
      () => {
        const result = completeStaticShell(shell, generateCompletion(scalarPositionalCli, shell), ['first']);
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim().split(/\r?\n/).sort()).toEqual(['first', 'payload']);
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} keeps zero-arity and hidden options out of value transitions`,
      () => {
        const script = generateCompletion(staticStateCli, shell);
        for (const optionWords of [['--check'], ['--check='], ['--target='], ['-t=']]) {
          const result = completeStaticShell(shell, script, [...optionWords, 'start']);
          expect(result.stderr).toBe('');
          expect(result.exitCode).toBe(0);
          expect(result.stdout.trim()).toBe('next');
        }
        const hiddenAlias = completeStaticShell(shell, script, ['--concealed', 'start']);
        expect(hiddenAlias.stderr).toBe('');
        expect(hiddenAlias.exitCode).toBe(0);
        expect(hiddenAlias.stdout.trim()).toBe('start');
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} stops a short cluster at an unknown member`,
      () => {
        const result = completeStaticShell(shell, generateCompletion(staticStateCli, shell), ['-zt', 'start']);
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe('next');
      },
      { timeout: 20_000 },
    );

    shellTest(
      `${shell} stops current short-cluster value lookup at an unknown member`,
      () => {
        const result = completeStaticShell(shell, generateCompletion(staticStateCli, shell), [], '-ztw');
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        expect(result.stdout).not.toContain('-ztweb');
        expect(result.stdout).not.toContain('-ztserver');
      },
      { timeout: 20_000 },
    );
  }

  test('Fish and PowerShell use their native registration interfaces', () => {
    const fish = generateCompletion(cli, 'fish');
    expect(fish).toContain('complete -c \'demo\'');
    expect(fish).toContain('__fish_complete_directories');

    const powerShell = generateCompletion(cli, 'powershell');
    expect(powerShell).toContain('Register-ArgumentCompleter -Native');
    expect(powerShell).toContain('System.Management.Automation.CompletionResult');
    expect(powerShell).toContain('[Convert]::ToByte');
    expect(powerShell).not.toContain('FromHexString');
    expect(powerShell).toContain('\'0:-m\' { return $true }');
    expect(powerShell).toContain('\'0:--mode\' { return $true }');
    expect(powerShell).toContain('\'0:-h\' { return $true }');
    expect(powerShell).toContain('\'0:--help\' { return $true }');
    expect(powerShell).toContain('\'0:-V\' { return $true }');
    expect(powerShell).toContain('\'0:--version\' { return $true }');
    expect(powerShell).not.toMatch(/^\s+'[^'\r\n]+',\s+'[^'\r\n]+'\s+\{ return \$true \}$/m);

    expect(fish).toContain('else if test $positional_allow_negative -eq 1');
    expect(fish).toContain('test $positional_allow_hyphen -eq 1');

    const dynamicPowerShell = generateCompletion(cli, 'powershell', { dynamic: true });
    expect(dynamicPowerShell).toContain('[Convert]::ToByte');
    expect(dynamicPowerShell).not.toContain('FromHexString');
  });

  for (const shell of ['fish', 'pwsh'] as const) {
    const executable = Bun.which(shell);
    const required = shell === 'pwsh' && process.platform === 'win32';
    test.skipIf(executable === null && !required)(
      `${shell} output has valid syntax when installed`,
      () => {
        if (executable === null) {
          throw new Error(`${shell} is required on ${process.platform}`);
        }
        const completionShell = shell === 'pwsh' ? 'powershell' : 'fish';
        const result = checkSyntax(shell, generateCompletion(cli, completionShell));
        expect(result.exitCode).toBe(0);
        expect(result.stderr).toBe('');
      },
      shell === 'pwsh' ? { timeout: 20_000 } : undefined,
    );
  }
});

describe('standalone completions match the dynamic resolver', () => {
  const shared = command('go', {
    visibleAliases: ['launch'],
    aliases: ['start'],
    args: [positional('place', parsers.enum(['south', 'west']))],
  });
  const parent = (name: string, short: string) =>
    command(name, {
      inferSubcommands: true,
      args: [option(name, parsers.enum([`${name}-val`]), { global: true, short })],
      subcommands: [command('secret', { hide: true }), shared],
    });
  const tree = command('argv-state', { subcommands: [parent('one', 'a'), parent('two', 'b')] });
  const clusters = command('argv-state', {
    args: [
      flag('verbose', { short: 'v' }),
      option('mode', parsers.enum(['fast', 'safe']), { short: 'm', requireEquals: true }),
      option('empty', parsers.string, { short: 'e', numArgs: 0 }),
      option('hidden', parsers.string, { short: 'x', hide: true }),
      positional('place', parsers.enum(['welcome', '-hmfast']), { allowHyphenValues: true }),
    ],
  });
  const multiple = command('argv-state', {
    args: [
      flag('verbose', { short: 'v' }),
      option('mode', parsers.enum(['fast', 'safe']), {
        short: 'm',
        numArgs: { min: 1, max: 3 },
        valueDelimiter: ',',
        valueTerminator: 'END',
      }),
      positional('place', parsers.enum(['forest']), { numArgs: 2, valueDelimiter: '📎' }),
    ],
    subcommands: [command('run', { args: [flag('child')] })],
  });
  const literalEmpty = command('argv-state', {
    args: [
      flag('verbose', { short: 'v' }),
      positional('program', parsers.enum(['node', 'bun'])),
      positional('arguments', parsers.enum(['--help', '--verbose', 'payload']), {
        trailingVarArg: true,
        literal: true,
      }),
    ],
  });
  const subcommandEmpty = command('argv-state', {
    args: [flag('verbose', { short: 'v' })],
    subcommands: [
      command('build', {
        args: [
          option('target', parsers.enum(['debug', 'release'])),
          positional('path', parsers.enum(['src/', 'dist/'])),
        ],
      }),
      command('test', { args: [flag('watch', { short: 'w' })] }),
    ],
  });
  const optionalEmpty = command('argv-state', {
    args: [
      option('mode', parsers.enum(['fast', 'safe']), { numArgs: { min: 0, max: 2 } }),
      positional('target', parsers.enum(['one', 'two'])),
    ],
  });
  const pathDependentEmpty = command('argv-state', {
    args: [flag('verbose', { short: 'v', global: true })],
    subcommands: [
      command('run', {
        args: [option('mode', parsers.enum(['fast', 'safe'])), positional('output', parsers.enum(['src/', 'dist/']))],
      }),
    ],
  });

  for (const shell of ['bash', 'zsh'] as const) {
    test.skipIf(Bun.which(shell) === null)(`${shell} keeps inline option values local to the completer`, () => {
      const setup = shell === 'bash'
        ? 'COMP_WORDS=(argv-state --mode=fast s) && COMP_CWORD=2'
        : 'words=(argv-state --mode=fast s) && CURRENT=3';
      const result = runShell(
        shell,
        `
compdef() { :; }
compadd() { :; }
${generateCompletion(multiple, shell)}
suffix=outer
${setup}
_bun_clap_argv_state
printf '%s\\n' "$suffix"
`,
      );
      expect(result.stderr).toBe('');
      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim()).toBe('outer');
    });
  }

  test.skipIf(Bun.which('pwsh') === null)(
    'PowerShell replaces only the active span in a longer command',
    () => {
      const script = generateCompletion(multiple, 'powershell');
      const result = runShell(
        [
          'pwsh',
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `${script}
foreach ($inputLine in @('-vmf|INVALID', '--mode |', '--mode fast,safe,fast f|', '--mode=fast,s|', '-vmfast,s|afe')) {
  $line = 'argv-state ' + $inputLine + ' --verbose'
  $results = TabExpansion2 ($line.Replace('|', '')) ($line.IndexOf('|'))
  $results.CompletionMatches | Select-Object -ExpandProperty CompletionText
}
`,
        ],
        '',
      );
      expect(result.stderr).toBe('');
      expect(result.exitCode).toBe(0);
      expect(result.stdout.trim().split(/\r?\n/u)).toEqual(['-vmfast', 'fast', 'safe', 'forest', 'safe', 'safe']);
    },
    20_000,
  );

  for (const shell of completionShells) {
    const shellTest = test.skipIf(Bun.which(shell === 'powershell' ? 'pwsh' : shell) === null);
    shellTest(
      `${shell} preserves prefixes and filters filesystem hints`,
      async () => {
        const paths = command('argv-state', {
          args: [
            option('path', parsers.string, { short: 'p', valueHint: 'file', valueDelimiter: ',' }),
            option('folder', parsers.string, { short: 'd', valueHint: 'directory', valueDelimiter: ',' }),
            positional('input', parsers.string, { valueHint: 'directory', valueDelimiter: ',' }),
          ],
        });
        const cwd = mkdtempSync(join(tmpdir(), 'completion-'));
        try {
          mkdirSync(join(cwd, 'sample-dir'));
          await Bun.write(join(cwd, 'sample-file'), '');
          const script = generateCompletion(paths, shell);
          for (const argv of [
            ['--path', 'sample'],
            ['--folder', 'sample'],
            ['--path=first,sample'],
            ['-dfirst,sample'],
            ['first,sample'],
          ]) {
            const current = argv.at(-1) ?? '';
            const expected = await resolveDynamicCompletion(paths, argv);
            expect(expected.current).toBe('sample');
            expect(expected.valueHint).toBe(argv[0]?.startsWith('--path') ? 'file' : 'directory');
            const prefix = current.slice(0, -expected.current.length);
            const entries = expected.valueHint === 'file' ? ['sample-dir', 'sample-file'] : ['sample-dir'];
            const result = completeStaticShell(shell, script, argv.slice(0, -1), current, cwd);
            expect(result.stderr).toBe('');
            expect(result.exitCode).toBe(0);
            const values = result.stdout
              .split(/\r?\n/u)
              .filter(Boolean)
              .map((line) => (line.split('\t', 1)[0] ?? '').replace(/\/$/u, ''));
            expect({ argv, values: values.sort() }).toEqual({ argv, values: entries.map((entry) => prefix + entry) });
          }
        } finally {
          rmSync(cwd, { recursive: true, force: true });
        }
      },
      { timeout: 20000 },
    );
    const compare = async (
      definition: Parameters<typeof generateCompletion>[0],
      inputs: string[][],
      policy: 'all' | 'empty-positional' = 'all',
    ) => {
      const script = generateCompletion(definition, shell);
      for (const argv of inputs) {
        const expected = await resolveDynamicCompletion(definition, argv);
        const result = completeStaticShell(shell, script, argv.slice(0, -1), argv.at(-1));
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        const values = result.stdout
          .split(/\r?\n/u)
          .filter(Boolean)
          .map((line) => line.split('\t', 1)[0] ?? '');
        const candidates = expected.candidates.map(({ value }) => value);
        // These empty positional fixtures suppress names until the user types a dash.
        const suggestions = policy === 'empty-positional' ? candidates.filter((value) => !value.startsWith('-')) : candidates;
        expect({ argv, values: values.sort() }).toEqual({ argv, values: suggestions.sort() });
      }
    };
    const compareEmptyPositional = async (
      definition: Parameters<typeof generateCompletion>[0],
      prefix: readonly string[],
    ) => compare(definition, [[...prefix, '']], 'empty-positional');
    shellTest(
      `${shell} prioritizes positionals and subcommands before an option prefix is typed`,
      () => {
        const result = completeStaticShell(shell, generateCompletion(multiple, shell), []);
        expect(result.stderr).toBe('');
        expect(result.exitCode).toBe(0);
        const values = result.stdout
          .trim()
          .split(/\r?\n/u)
          .map((line) => line.split('\t', 1)[0] ?? '');
        expect(values.sort()).toEqual(['forest', 'run']);
      },
      { timeout: 20_000 },
    );
    shellTest(
      `${shell} completes an empty pending value at every option boundary`,
      () => compare(multiple, [['--mode', ''], ['--mode', 'fast', ''], ['-m'], ['-m', 'fast', '']]),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} preserves literal positional ownership for empty words`,
      () =>
        compare(literalEmpty, [
          ['node', ''],
          ['node', 'payload', ''],
          ['node', '--'],
        ]),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} carries an empty cursor through a selected subcommand`,
      () => compare(subcommandEmpty, [['build', '--target', '']]),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} preserves positional-only output after a subcommand value`,
      () => compareEmptyPositional(subcommandEmpty, ['build', '--target', 'debug']),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} keeps optional values and the following empty word aligned`,
      () =>
        compare(optionalEmpty, [
          ['--mode', ''],
          ['--mode', 'fast', ''],
        ]),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} preserves positional-only output for an optional root`,
      () => compareEmptyPositional(optionalEmpty, []),
      {
        timeout: 30_000,
      },
    );
    shellTest(
      `${shell} retains the selected command path while completing an empty value`,
      () => compare(pathDependentEmpty, [['run', '--mode', '']]),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} preserves positional-only output on the selected path`,
      () => compareEmptyPositional(pathDependentEmpty, ['run', '--mode', 'fast']),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} inherits globals through the selected path to a shared command`,
      () =>
        compare(tree, [
          ['tw'],
          ['two', 'lau'],
          ['two', 'go', '--two', 'two-'],
          ['two', 'go', '--on'],
          ['two', 'go', '-b', 't'],
          ['two', 'start', '--tw'],
          ['two', 'la', '-b', 't'],
          ['one', 'launch', '--one', 'o'],
        ]),
      { timeout: 20_000 },
    );
    shellTest(
      `${shell} stops at the first option in a cluster and respects positional boundaries`,
      () => compare(clusters, [['-m'], ['-vm'], ['-vm='], ['-vmf'], ['-hmf'], ['-emf'], ['-xmf'], ['-M', 'fa'], ['-']]),
      { timeout: 20_000 },
    );
    shellTest(
      `${shell} counts attached and separate values against the same limit`,
      () =>
        compare(multiple, [
          ['--mode=fast,safe', 'f'],
          ['--mode=fast,safe', 'fast', 'f'],
          ['-vm=fast,safe', 'f'],
          ['-vm=fast,safe', 'fast', 'f'],
          ['-vmfast', 'safe,fast', 'f'],
          ['--mode', 'fast', 'safe,fast', 'f'],
          ['-vm=', 'safe', 'fast', 'f'],
          ['--mode=', 'safe', 'fast', 'f'],
        ]),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} routes pending values, delimiters, terminators and subcommands`,
      () =>
        compare(multiple, [
          ['ru'],
          ['--mode', 'fast', 'run'],
          ['-vmfast', 's'],
          ['-vm', 'fast', 's'],
          ['--mode', 'fast', 's'],
          ['--mode=fast', 'safe', 'f'],
          ['--mode', 'fast,'],
          ['--mode', 'fast,s'],
          ['--mode', 'fast', '--v'],
          ['--mode', 'fast', 'END', 'f'],
          ['--mode', 'fast', 'run', '--c'],
          ['-vm', 'run', '--c'],
          ['--mode', 'fast', 'end', 'f'],
          ['-vmfast,s'],
          ['-vm=fast,s'],
          ['--mode=fast,s'],
          ['--mode', 'fast,safe,fast', 'f'],
          ['forest📎f'],
        ]),
      { timeout: 30_000 },
    );
    shellTest(
      `${shell} treats a joined literal positional as a whole value`,
      () =>
        compare(
          command('argv-state', {
            args: [
              positional('expression', parsers.enum(['fast,safe', 'slow']), {
                trailingVarArg: true,
                literal: true,
                joinWith: ' ',
                valueDelimiter: ',',
              }),
            ],
          }),
          [['fast,s']],
        ),
      { timeout: 20_000 },
    );
    if (shell === 'powershell') {
      shellTest(
        'PowerShell uses each parser’s case policy after a delimiter',
        () =>
          compare(
            command('argv-state', {
              args: [
                option('strict', parsers.enum(['fast', 'safe']), { valueDelimiter: ',' }),
                option('folded', parsers.enum(['fast', 'safe'], { ignoreCase: true }), { valueDelimiter: ',' }),
              ],
            }),
            [['--strict=fast,S'], ['--folded=fast,S']],
          ),
        { timeout: 20_000 },
      );
    }
  }
});

function completeStaticShell(
  shell: CompletionShell,
  script: string,
  prefix: readonly string[],
  current = '',
  cwd = process.cwd(),
) {
  const hasCurrentWord = current.length > 0;
  const words = ['argv-state', ...prefix, ...(hasCurrentWord ? [current] : [])];
  switch (shell) {
    case 'bash': {
      const compWords = hasCurrentWord ? 'COMP_WORDS=("$@")' : 'COMP_WORDS=("$@" "")';
      const compCword = hasCurrentWord ? 'COMP_CWORD=$(($# - 1))' : 'COMP_CWORD=$#';
      return runShell(
        ['bash', '--noprofile', '--norc', '-s', '--', ...words],
        [script, compWords, compCword, '_bun_clap_argv_state', `printf "%s\\n" "\${COMPREPLY[@]}"`].join('\n'),
        cwd,
      );
    }
    case 'zsh': {
      const zshWords = hasCurrentWord ? 'words=("$@")' : 'words=("$@" "")';
      const zshCurrent = hasCurrentWord ? 'CURRENT=$#' : 'CURRENT=$(($# + 1))';
      return runShell(
        ['zsh', '-f', '-s', '--', ...words],
        [
          'compdef() { :; }',
          '_files() { local pathName; for pathName in "$PREFIX"*(N); do print -r -- "$IPREFIX$pathName"; done; }',
          '_directories() { local pathName; for pathName in "$PREFIX"*(N/); do print -r -- "$IPREFIX$pathName"; done; }',
          'compadd() {',
          '  local prefix="" candidate',
          '  while (( $# )) && [[ "$1" != -- ]]; do',
          '    case "$1" in -p) prefix="$2"; shift ;; -d|-M) shift ;; esac',
          '    shift',
          '  done',
          '  shift',
          '  for candidate in "$@"; do',
          `    [[ "$prefix$candidate" == "\${words[CURRENT]}"* ]] && print -r -- "$prefix$candidate"`,
          '  done',
          '  return 0',
          '}',
          script,
          zshWords,
          zshCurrent,
          '_bun_clap_argv_state',
        ].join('\n'),
        cwd,
      );
    }
    case 'fish': {
      const commandText = [
        script,
        `complete --do-complete (string join " " -- $argv)${hasCurrentWord ? '' : '" "'}`,
      ].join('\n');
      return runShell(['fish', '--no-config', '-c', commandText, '--', ...words], '', cwd);
    }
    case 'powershell': {
      const input = words.join(' ').replaceAll('\'', '\'\'');
      const line = hasCurrentWord ? input : `${input} `;
      const currentValue = current.replaceAll('\'', '\'\'');
      const completerCurrent = hasCurrentWord ? `'${currentValue}'` : '""';
      const commandText = [
        'function Register-ArgumentCompleter {',
        '  param([switch]$Native, [string]$CommandName, [scriptblock]$ScriptBlock)',
        '  $script:completer = $ScriptBlock',
        '}',
        script,
        `$line = '${line}'`,
        '$tokens = $null; $errors = $null',
        '$ast = [System.Management.Automation.Language.Parser]::ParseInput($line, [ref]$tokens, [ref]$errors)',
        `& $script:completer ${completerCurrent} $ast.EndBlock.Statements[0].PipelineElements[0] $line.Length | Select-Object -ExpandProperty CompletionText`,
      ].join('\n');
      return runShell(['pwsh', '-NoProfile', '-NonInteractive', '-Command', commandText], '', cwd);
    }
  }
}

function checkSyntax(shell: 'bash' | 'zsh' | 'fish' | 'pwsh', script: string) {
  const args = shell === 'fish'
    ? [shell, '--no-execute']
    : shell === 'pwsh'
    ? [shell, '-NoProfile', '-NonInteractive', '-Command', '-']
    : [shell, '-n'];
  return runShell(args, script);
}

function runShell(command: string | readonly string[], script: string, cwd = process.cwd()) {
  const args = typeof command === 'string' ? [command] : [...command];
  const result = Bun.spawnSync(args, {
    cwd,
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

async function withDynamicCompletion<Result>(callback: () => Promise<Result>): Promise<Result> {
  const previous = Bun.env[dynamicCompletionEnvironment];
  Bun.env[dynamicCompletionEnvironment] = '1';
  try {
    return await callback();
  } finally {
    if (previous === undefined) {
      delete Bun.env[dynamicCompletionEnvironment];
    } else {
      Bun.env[dynamicCompletionEnvironment] = previous;
    }
  }
}
