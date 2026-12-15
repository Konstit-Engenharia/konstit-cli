#!/usr/bin/env bun

import {
  colorFlag,
  command,
  completionShells,
  flag,
  option,
  parsers,
  positional,
} from '../src';

const repositoryUrl = 'https://github.com/oven-sh/bun';
const remoteParser = parsers.object({
  name: { parser: parsers.string, aliases: ['n'], describe: 'Remote name' },
  tags: {
    parser: parsers.enum(['auto', 'all', 'none']),
    default: 'auto',
    describe: 'Which tags to fetch',
  },
});

const clone = command('clone', {
  about: 'Clone a repository',
  afterHelp: 'Try --remote=tags=nnoe to see a spelling correction and a placeholder for the missing name.',
  enableJsonFlag: true,
  examples: [
    { args: { repository: repositoryUrl, directory: '.' } },
    { args: { repository: repositoryUrl, directory: '.', bare: true, config: ['core.filemode=false'] } },
    { args: { repository: repositoryUrl, directory: '.', remote: 'name=upstream,tags=none' } },
  ],
  args: [
    positional('repository', parsers.url, {
      required: true,
      describe: 'Repository URL',
    }),
    positional('directory', parsers.path({ kind: 'directory', mustExist: true }), {
      required: true,
      valueHint: 'directory',
      describe: 'Target directory',
    }),
    flag('bare', {
      describe: 'Create a bare repository',
    }),
    option('remote', remoteParser, {
      valueName: 'name=NAME[,tags=MODE]',
      describe: 'Set the remote name and tag policy (auto, all, none)',
    }),
    option('config', parsers.keyValue, {
      short: 'c',
      repeatable: true,
      valueName: 'KEY=VALUE',
      describe: 'Set configuration before fetching',
    }),
  ],
  handler: ({ repository, directory, bare, remote, config }, { output, style }) => {
    const repositoryText = style(repository.href, { color: 'cyan' });
    const repositoryLabel = style.link(repository, { label: repositoryText });
    output.log(`clone ${repositoryLabel}`);
    output.log(`directory: ${style.path(directory)}`);
    if (bare) {
      output.log('bare repository');
    }
    if (remote) {
      output.log(`remote: ${remote.name} (tags: ${remote.tags})`);
    }
    for (const { key, value } of config) {
      output.log(`config: ${key}=${value}`);
    }
    return {
      repository: repository.href,
      directory,
      bare,
      remote: remote ?? null,
      config: config.map(({ key, value }) => ({ key, value })),
    };
  },
});

const commit = command('commit', {
  about: 'Record changes',
  enableJsonFlag: true,
  camelCaseArgs: true,
  examples: [{ args: { message: 'Fix tag fetching' } }, { args: { 'amend': true, 'no-edit': true } }],
  args: [
    option('message', parsers.string, {
      short: 'm',
      describe: 'Set the commit message',
      valueName: 'MESSAGE',
    }),
    flag('amend', { describe: 'Replace the last commit' }),
    flag('no-edit', { describe: 'Reuse the last commit message with --amend' }),
  ],
  groups: [{ name: 'commit-message', members: ['message', 'no-edit'], required: true }],
  requires: [['no-edit', 'amend']],
  handler: ({ message, amend, noEdit }, { output, style }) => {
    output.log(`commit: ${style(message ?? '(reuse previous message)', { color: 'green' })}`);
    if (amend) {
      output.log('amend previous commit');
    }
    return { message: message ?? null, amend, noEdit };
  },
});

const completion = command('completion', {
  about: 'Generate a shell completion script',
  args: [positional('shell', parsers.enum(completionShells), { required: true })],
  examples: [{ args: { shell: 'zsh' } }],
  handler: async ({ shell }, { stdout }) => {
    const { generateCompletion } = await import('../src/completion');
    await stdout(
      generateCompletion(cli, shell, {
        executable: 'tiny-git',
        dynamic: true,
      }),
    );
  },
});

const cli = command('tiny-git', {
  version: '0.1.0',
  about: 'Preview Git operations without changing a repository.',
  afterHelp: 'Try tiny-git commit --no-edit to see a suggested correction.',
  args: [colorFlag('color')],
  subcommands: [clone, commit, completion],
  inferSubcommands: true,
  subcommandRequired: true,
  defaultToHelp: true,
  disableHelpSubcommand: true,
});

process.exitCode = await cli.run({ repair: 'suggest' });
