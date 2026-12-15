import {
  expect,
  test,
} from 'bun:test';

import * as completionApi from '../../src/completion';
import * as mainApi from '../../src/index';

test('keeps the runtime package exports explicit', () => {
  expect(Object.keys(mainApi).sort()).toEqual([
    'CliError',
    'CommandFailure',
    'DisplayKind',
    'ErrorKind',
    'colorFlag',
    'command',
    'completionShells',
    'count',
    'describeCommand',
    'diffCommands',
    'flag',
    'generateConfigSchema',
    'getConfigValueFile',
    'getValueSource',
    'getWarnings',
    'hookToken',
    'isCompletionShell',
    'loadConfig',
    'loadConfigs',
    'option',
    'parsers',
    'positional',
    'renderManPage',
    'renderMarkdown',
    'validateConfig',
    'writeBatches',
  ]);
  expect(Object.keys(completionApi).sort()).toEqual([
    'completionShells',
    'dynamicCompletionEnvironment',
    'generateCompletion',
    'isCompletionShell',
    'resolveDynamicCompletion',
  ]);
});

test('keeps the parser namespace explicit', () => {
  expect(Object.keys(mainApi.parsers).sort()).toEqual([
    'bigint',
    'boolean',
    'byteSize',
    'color',
    'cron',
    'custom',
    'date',
    'duration',
    'enum',
    'float',
    'integer',
    'json',
    'keyValue',
    'list',
    'literal',
    'map',
    'object',
    'pair',
    'path',
    'range',
    'record',
    'refine',
    'regex',
    'string',
    'tuple',
    'union',
    'url',
  ]);
});
