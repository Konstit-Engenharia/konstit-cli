import {
  describe,
  expect,
  test,
} from 'bun:test';

import {
  command,
  flag,
  option,
  parsers,
  positional,
} from '../../src';
import {
  dynamicCompletionEnvironment,
  generateCompletion,
} from '../../src/completion';

const bash = Bun.which('bash');

describe('shell script registration and alias visibility', () => {
  test('registers only declared Fish options when built-ins are disabled', () => {
    const cli = command('tool', { disableHelpFlag: true, args: [flag('verbose')] });
    const script = generateCompletion(cli, 'fish');
    expect(script).toContain('-l \'verbose\'');
    expect(script).not.toContain('-l \'help\'');
    expect(script).not.toContain('-s \'h\'');
  });

  test('registers dynamic fish completion for an executable path', () => {
    const script = generateCompletion(command('tool'), 'fish', { dynamic: true, executable: './bin/tool' });
    expect(script).toContain('complete -p \'./bin/tool\'');
    expect(script).toContain(dynamicCompletionEnvironment);
  });

  test('covers shell quoting, path registration, aliases, and positional values', () => {
    const cli = command('edge', {
      args: [
        option('mode', parsers.enum(['dev', 'prod']), {
          short: 'm',
          aliases: ['build-mode'],
          describe: 'Build mode',
        }),
        option('directory', parsers.string, { valueHint: 'directory' }),
        positional('target', parsers.enum(['web', 'server'])),
      ],
    });

    const bash = generateCompletion(cli, 'bash', { executable: '1\'tool' });
    expect(bash).toContain('_bun_clap__1_tool');
    expect(bash).toContain('\'1\'"\'"\'tool\'');

    const fish = generateCompletion(cli, 'fish', { executable: './edge\\tool' });
    expect(fish).toContain('complete -p \'./edge\\\\tool\'');
    expect(fish).toContain('-l \'build-mode\'');
    expect(fish).toContain('web');
    expect(fish).toContain('server');

    const powerShell = generateCompletion(cli, 'powershell', {
      executable: 'edge\'tool',
    });
    expect(powerShell).toContain('\'edge\'\'tool\'');

    const files = command('files', { args: [positional('file')] });
    expect(generateCompletion(files, 'bash')).toContain('_allows_files');
    expect(generateCompletion(files, 'zsh')).toContain('_allows_files');
    expect(generateCompletion(files, 'powershell')).toContain('$allowsFiles');
  });

  test.skipIf(bash === null)('hides aliases from candidates but recognizes them while scanning', () => {
    if (bash === null) {
      return;
    }
    const cli = command('tool', {
      subcommands: [
        command('run', {
          aliases: ['legacy'],
          visibleAliases: ['execute'],
          args: [flag('child')],
        }),
      ],
    });

    const script = `${generateCompletion(cli, 'bash')}
COMP_WORDS=(tool "")
COMP_CWORD=1
_bun_clap_tool
printf 'ROOT:%s\\n' "\${COMPREPLY[*]}"
COMP_WORDS=(tool legacy --c)
COMP_CWORD=2
_bun_clap_tool
printf 'HIDDEN_ALIAS:%s\\n' "\${COMPREPLY[*]}"
`;
    const result = Bun.spawnSync([bash], {
      stdin: Buffer.from(script),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(result.exitCode).toBe(0);
    const rootCandidates = result.stdout
      .toString()
      .split('\n')
      .find((line) => line.startsWith('ROOT:'));
    expect(rootCandidates).toBeDefined();
    expect(rootCandidates).not.toContain('legacy');
    expect(result.stdout.toString()).toContain('HIDDEN_ALIAS:--child');
  });

  test('rejects an unsupported shell in dynamic mode', () => {
    expect(() => generateCompletion(command('tool'), 'nu' as 'bash', { dynamic: true })).toThrow(
      'Unsupported completion shell',
    );
  });
});
