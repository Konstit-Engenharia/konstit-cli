import {
  CliError,
  colorFlag,
  command,
  CommandFailure,
  completionShells,
  count,
  describeCommand,
  diffCommands,
  flag,
  generateConfigSchema,
  getValueSource,
  getWarnings,
  loadConfig,
  option,
  parsers,
  positional,
  renderManPage,
  renderMarkdown,
  writeBatches,
  type CommandChange,
  type CommandChangeKind,
  type CommandChangeSeverity,
  type CommandConfig,
  type CommandConfigSchema,
  type CommandExample,
  type CommandExampleInput,
  type CommandMetadata,
  type CommandValidationIssue,
  type ConditionalDefaultMetadata,
  type ConsoleOptions,
  type ConsoleWriters,
  type DeprecationWarning,
  type EnumParserOptions,
  type EnumValue,
  type FileStat,
  type FileStyleOptions,
  type HandlerConsole,
  type Infer,
  type InferConfig,
  type InferHandlerArgs,
  type KeyValuePair,
  type LinkStyleOptions,
  type ListParserOptions,
  type MetadataValue,
  type ObjectField,
  type ObjectFieldMetadata,
  type ObjectParserOptions,
  type OutputWriter,
  type PairParserOptions,
  type ParseOptions,
  type ParseOutcome,
  type ParserMetadata,
  type PathParserOptions,
  type PathStyleOptions,
  type RecordParserOptions,
  type RunOptions,
  type RunParsedOptions,
  type Style,
  type StyleOptions,
  type SyncOutputWriter,
  type TupleParserOptions,
  type ValueParser,
  type ValuePathSegment,
  type ValueSource,
  type WriteBatchesOptions,
} from '@konstit/cli';
import {
  dynamicCompletionEnvironment,
  generateCompletion,
  resolveDynamicCompletion,
  type CompletionOptions,
  type DynamicCompletionProvider,
} from '@konstit/cli/completion';
import {
  invoke,
  type InvokeOptions,
  type InvokeResult,
} from '@konstit/cli/testing';

type Equal<Left, Right> = (<Value>() => Value extends Left ? 1 : 2) extends <Value>() => Value extends Right ? 1 : 2 ? true : false;
type Expect<Value extends true> = Value;

const filter = parsers.map(parsers.pair(parsers.integer, parsers.string), ({ key, value }) => ({ column: key, value }));
const targets: ListParserOptions = { maxItems: 2025 };
const tupleOptions: TupleParserOptions = { separator: ':' };
const _literal: ValueParser<false> = parsers.literal(false);
const workers = parsers.union(parsers.literal('auto'), parsers.integer);
const _queue: ValueParser<readonly [string, 'auto' | number]> = parsers.tuple([parsers.string, workers], tupleOptions);
const recordOptions: RecordParserOptions = { separator: ';', keyValueSeparator: ':', maxItems: 2 };
const limits = parsers.record(parsers.enum(['web', 'api']), workers, recordOptions);
const serverOptions: ObjectParserOptions = { ignoreCase: true, separator: ';', keyValueSeparator: ':' };
const port = {
  parser: parsers.integer,
  aliases: ['p'],
  describe: 'TCP port',
  default: 8080,
} satisfies ObjectField<number>;
const server = parsers.object(
  { host: parsers.string, port, name: { parser: parsers.string, required: false } },
  serverOptions,
);
type _Server = Expect<
  Equal<typeof server, ValueParser<{ readonly host: string; readonly port: number; readonly name?: string; }>>
>;
type _Limits = Expect<
  Equal<typeof limits, ValueParser<{ readonly web?: 'auto' | number; readonly api?: 'auto' | number; }>>
>;
const separator: PairParserOptions = { separator: '=' };
const transform = parsers.pair(
  parsers.list(parsers.integer, targets),
  parsers.list(parsers.enum(['trim', 'upper'])),
  separator,
);
const lines = command('lines', {
  camelCaseArgs: true,
  args: [
    option('where-eq', filter, { repeatable: true }),
    option('transform', transform, { repeatable: true }),
    option('zip-entry'),
    option('skip_rows', parsers.integer, { default: 0 }),
  ],
  validate(args) {
    type _Entry = Expect<Equal<(typeof args)['zip-entry'], string | undefined>>;
  },
  handler(args): void {
    type _Signature = Expect<Equal<typeof args, InferHandlerArgs<typeof lines>>>;
    runLines(args);
  },
});

function runLines(args: InferHandlerArgs<typeof lines>): void {
  const column = args.whereEq[0]?.column;
  const step = args.transform[0]?.value[0];
  type _Column = Expect<Equal<typeof column, number | undefined>>;
  type _Step = Expect<Equal<typeof step, 'trim' | 'upper' | undefined>>;
  type _Default = Expect<Equal<typeof args.skipRows, number>>;
  type _Entry = Expect<Equal<typeof args.zipEntry, string | undefined>>;
}

function configure<const Casing extends boolean>(camelCaseArgs: Casing) {
  return command('tool', { args: [option('zip-entry')], camelCaseArgs });
}
const converted = configure(true);
const original = configure(false);
type _Converted = Expect<Equal<keyof InferHandlerArgs<typeof converted>, 'zipEntry'>>;
type _Original = Expect<Equal<keyof InferHandlerArgs<typeof original>, 'zip-entry'>>;
type _Parsed = Expect<Equal<Infer<typeof converted>, Infer<typeof original>>>;

const deployExample: CommandExample = {
  command: 'tool --config app.json deploy --region us',
  description: 'Deploy to the US region.',
};
const deployArgsExample = { args: { region: 'eu' } } as const satisfies CommandExampleInput;
const child = command('deploy', {
  examples: [deployExample, deployArgsExample],
  args: [option('region', parsers.enum(['us', 'eu']), { required: true }), flag('dryRun')],
  requiresValue: [['dryRun', 'region', 'us']],
  validate({ region, dryRun }) {
    type _RegionIsExact = Expect<Equal<typeof region, 'us' | 'eu'>>;
    if (dryRun && region === 'eu') {
      const issue: CommandValidationIssue<'region' | 'dryRun'> = {
        argumentName: 'region',
        relatedArguments: ['dryRun'],
        message: 'The selected region does not support dry runs.',
      };
      return issue;
    }
  },
  handler: async ({ region }, { stdout }) => {
    if (region === 'eu') {
      throw new CommandFailure('Deployment is unavailable.', 4);
    }
    const written: Promise<void> = stdout(region);
    await written;
  },
});
const cli = command('tool', {
  args: [
    option('config', parsers.string, { required: true, sensitive: true }),
    option('define', parsers.keyValue),
    positional('files', parsers.string, { trailingVarArg: true }),
    colorFlag('color'),
    count('verbose'),
  ],
  subcommands: [child],
  subcommandRequired: true,
});

type Actual = Infer<typeof cli>;
type Expected = {
  readonly config: string;
  readonly define: KeyValuePair | undefined;
  readonly files: readonly string[];
  readonly color: boolean;
  readonly verbose: number;
  readonly subcommand: {
    readonly name: 'deploy';
    readonly args: {
      readonly region: 'us' | 'eu';
      readonly dryRun: boolean;
    };
  };
};
type _InferContract = Expect<Equal<Actual, Expected>>;

const _parser: ValueParser<number> = parsers.custom('PORT', Number);
const pathParserOptions: PathParserOptions = { kind: 'file', mustExist: true };
const _pathParser: ValueParser<string> = parsers.path(pathParserOptions);
const outcome: ParseOutcome<Actual> = cli.parse(['--config', 'tool.json', 'deploy', '--region', 'us']);
const completionOptions: CompletionOptions = { dynamic: true };
const _provider: DynamicCompletionProvider<Actual> = ({ values }) => {
  return values.config === 'tool.json' ? ['us', 'eu'] : [];
};
const _script: string = generateCompletion(cli, completionShells[0], completionOptions);
const _errorType: typeof CliError = CliError;

function _checkBatchTypes(batches: AsyncIterable<readonly (readonly string[])[]>, write: OutputWriter) {
  const options: WriteBatchesOptions<readonly string[]> = {
    write,
    serialize: (row) => row.join(','),
    brokenPipe: 'stop',
    bufferSize: 1024,
  };
  const _written: Promise<void> = writeBatches(batches, options);
  void writeBatches(batches, {
    write,
    serialize(row) {
      type _Row = Expect<Equal<typeof row, readonly string[]>>;
      return JSON.stringify(row);
    },
  });
  // @ts-expect-error serializers must return strings synchronously
  void writeBatches(batches, { write, serialize: async () => '' });
}

function _checkConsumerRunTypes() {
  const chunks: string[] = [];
  const stderr: OutputWriter = (text) => Promise.resolve(chunks.push(text));
  const syncWriter: SyncOutputWriter = (text) => chunks.push(text);
  const output: ConsoleWriters = { stdout: syncWriter, stderr: () => {} };
  const consoleOptions: ConsoleOptions = { output, lsColors: '*.csv=38;5;114' };
  const stdin: ReadableStream<Uint8Array> = new Blob(['input']).stream();
  const parseOptions: ParseOptions = { env: { PROFILE: 'test' } };
  const options: RunParsedOptions = { ...consoleOptions, parseErrorExitCode: 1, color: false, stdin, stderr };
  const runOptions: RunOptions = { ...options, ...parseOptions, argv: [] };
  const _executed: Promise<number> = cli.runParsed(outcome, options);
  const _attempted: Promise<number> = cli.runParsed(cli.tryParse([], parseOptions), options);
  const _run: Promise<number> = cli.run(runOptions);
  const invokeOptions: InvokeOptions = {
    ...parseOptions,
    stdin,
    parseErrorExitCode: 7,
    formatParseError(error) {
      type _Path = Expect<Equal<typeof error.valuePath, readonly ValuePathSegment[] | undefined>>;
      return error.message;
    },
  };
  const _invocation: Promise<InvokeResult> = invoke(
    cli,
    ['--config', 'tool.json', 'deploy', '--region', 'us'],
    invokeOptions,
  );
  const _configSchema: CommandConfigSchema = generateConfigSchema(cli);
  const _loadedConfig: Promise<CommandConfig> = loadConfig('tool.json');
  // @ts-expect-error a child parse result cannot replace the root result
  void cli.runParsed(child.parse(['--region', 'us']));
  // @ts-expect-error runParsed cannot take argv
  void cli.runParsed(outcome, { argv: [] });
  // @ts-expect-error synchronous output sinks reject promises
  void cli.run({ output: { stdout: async (_text: string) => {} } });
  // @ts-expect-error synchronous output sinks reject promised byte counts
  void cli.runParsed(outcome, { output: { stderr: (text) => Promise.resolve(text.length) } });
}

function _checkConsumerConsoleTypes() {
  const app = command('styled', {
    handler: async (_args, context) => {
      const style: Style = context.style;
      const output: HandlerConsole = context.output;
      type _ConsoleContract = Expect<
        Equal<HandlerConsole, Record<'log' | 'debug' | 'info' | 'warn' | 'error', (...data: unknown[]) => void>>
      >;
      type _StyleReturnsString = Expect<Equal<ReturnType<Style>, string>>;
      const options: StyleOptions = { stream: 'stderr', color: '#dc2626', background: 'black', bold: true };
      const linkOptions: LinkStyleOptions = { stream: 'stdout', label: 'Documentation' };
      const stats: FileStat = { mode: 0o100644, nlink: 1 };
      const fileOptions: FileStyleOptions = { stats, targetStats: null, label: 'report.csv' };
      const pathOptions: PathStyleOptions = { stream: 'stdout', label: 'report.csv' };
      const filename: string = style.file('/data/report.csv', fileOptions);
      const inspected: string = style.path('/data/report.csv', pathOptions);
      const docs: string = style.link(new URL('https://example.com/docs'), linkOptions);
      output.info(filename);
      await context.stdout(docs);
      await context.stdout(await new Response(context.stdin).text());
      await context.stderr(style(inspected, options));
      // @ts-expect-error the handler's style binding is immutable
      context.style = style;
      // @ts-expect-error the handler's output binding is immutable
      context.output = output;
      output.log('Count: %d', 42);
    },
  });
  void app.run({ lsColors: false });
}

function _checkConsumerMetadataTypes() {
  const port = parsers.refine(parsers.integer, (value) => value > 0, 'Expected a positive port');
  const _label: ValueParser<string> = parsers.map(port, (value) => `port:${value}`);
  const app = command('serve', {
    args: [
      option('port', port, {
        aliases: ['listen'],
        deprecatedAliases: { listen: 'Use --port.' },
        default: 3000,
      }),
    ],
    handler: ({ port: _port }) => {},
  });
  const config: InferConfig<typeof app> = { $schema: './serve.schema.json', values: { port: '8080' } };
  // @ts-expect-error config uses the raw token even for numeric parsers
  const _invalid: InferConfig<typeof app> = { values: { port: 8080 } };
  option('header', parsers.keyValue, { repeatable: true, uniqueBy: ({ key }) => key.toLowerCase() });
  const result = app.tryParse([], { config });
  const _warnings: readonly DeprecationWarning[] = getWarnings(result);
  if (result.type === 'value') {
    const _source: ValueSource | undefined = getValueSource(result.value, 'port');
    // @ts-expect-error source lookup requires a declared argument name
    getValueSource(result.value, 'unknown');
  } else if (result.type === 'error') {
    const _position: number | undefined = result.error.tokenIndex;
    const _path: readonly string[] = result.error.commandPath;
  }
  const _metadata: CommandMetadata = describeCommand(app);
  const changes: readonly CommandChange[] = diffCommands(_metadata, app, { includeHidden: true });
  const _changeKind: CommandChangeKind | undefined = changes[0]?.kind;
  type _Severities = Expect<Equal<CommandChangeSeverity, 'breaking' | 'behavioral' | 'compatible'>>;
  for (const change of changes) {
    const _severity: CommandChangeSeverity = change.severity;
    // @ts-expect-error classification is immutable
    change.severity = 'compatible';
    if (change.kind === 'arity-changed') {
      const _max: number | null = change.current.max;
    }
    // @ts-expect-error diff results are immutable
    change.commandPath.push('extra');
  }
  const serverParser = describeCommand(command('tool', { args: [option('server', server)] })).arguments[0]?.parser;
  const _fields: readonly ObjectFieldMetadata[] | undefined = serverParser?.fields;
  const _fallback: MetadataValue | undefined = _fields?.[1]?.defaultValue;
  const _child: ParserMetadata | undefined = _fields?.[1]?.parser;
  const _kind: 'list' | 'pair' | 'tuple' | 'union' | 'record' | 'object' | undefined = _child?.kind;
  const _key: ParserMetadata | undefined = _child?.key;
  const _limit: number | undefined = _child?.value?.maxItems;
  const _alternatives: readonly ParserMetadata[] | undefined = _child?.value?.item?.items?.[0]?.alternatives;
  // @ts-expect-error nested parser arrays are immutable
  _child?.items?.reverse();
  // @ts-expect-error parser metadata excludes executable methods
  _alternatives?.[0]?.parse('auto');
  // @ts-expect-error metadata is immutable
  _fields?.[0]?.aliases.push('extra');
  const _markdown: string = renderMarkdown(app);
  const _man: string = renderManPage(app, { section: '1', date: '2026-10-18' });
  const _run: Promise<number> = app.run({
    config,
    onWarning: (warning) => {
      const _message = warning.message;
    },
  });
}

function _checkConsumerDefaultTypes() {
  const choice: EnumValue<'production'> = {
    value: 'production',
    aliases: ['prod'],
    describe: 'Production mode',
  };
  const options: EnumParserOptions = { ignoreCase: true };
  const mode = parsers.enum(['development', choice], options);
  const app = command('defaults', {
    args: [
      option('mode', mode, { default: 'development' }),
      option('port', parsers.integer, { default: 3000 }),
      option('tags', parsers.string, { repeatable: true, defaultValues: ['local'] }),
      option('pair', parsers.integer, { numArgs: 2, defaultValues: [1, 2] }),
    ],
    defaultIf: [{ source: 'mode', equals: 'production', target: 'port', value: 443 }],
    argsOverrideSelf: true,
  });
  type ExpectedDefaults = {
    readonly mode: 'development' | 'production';
    readonly port: number;
    readonly tags: readonly string[];
    readonly pair: readonly [number, number];
  };
  type _DefaultsContract = Expect<Equal<Infer<typeof app>, ExpectedDefaults>>;
  const _rule: ConditionalDefaultMetadata | undefined = describeCommand(app).defaultIf[0];
  command('invalid-condition', {
    args: [option('mode', mode), option('port', parsers.integer)],
    // @ts-expect-error conditions compare canonical values, not enum aliases
    defaultIf: [{ source: 'mode', equals: 'prod', target: 'port', value: 443 }],
  });
  command('invalid-default', {
    args: [option('mode', mode), option('port', parsers.integer)],
    // @ts-expect-error conditional values must match the target parser output
    defaultIf: [{ source: 'mode', target: 'port', value: '443' }],
  });
}

const _completionEnvironment = dynamicCompletionEnvironment;
void resolveDynamicCompletion(cli, ['deploy', '--region', '']);
