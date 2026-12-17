# @konstit/cli

A declarative, type-safe command-line parser for Bun.

The command and argument factories infer the successful parse type from one static schema. This is
an independent TypeScript implementation inspired by clap. It is not a source port.

## Type safety

- Value parsers determine the returned TypeScript type.
- `parsers.union()` infers the union of its alternatives. `parsers.tuple()` infers a readonly tuple.
- `parsers.record()` infers a readonly object with optional keys and typed values.
- `parsers.object()` infers each named field independently, including optional and defaulted fields.
- `required: true` removes `undefined` when the configured arity guarantees a value.
- `required: 'without-subcommand'` narrows the value in direct invocations.
- `default` keeps a value present.
- `defaultValues` keeps a collection present, preserving fixed tuple types.
- `repeatable: true` returns `readonly Value[]`.
- `numArgs: 2` returns an exact readonly tuple for a non-repeated argument.
- Ranged and repeated arity return readonly arrays.
- Flags and counters return `boolean` and `number`.
- Subcommands return a discriminated union.
- `subcommandRequired: true` removes `undefined` from that union.
- Argument names and conditional values in relations are checked.
- Duplicate argument, subcommand, and group names fail during type checking.
- Widened arrays and JavaScript input receive structural runtime validation.
- Handler contexts preserve the exact type of each global argument.
- `InferConfig<typeof cli>` checks raw configuration keys and value types across the command tree.

## Supported behavior

- Long and short options, attached values, clusters, and counters
- Repeatable, fixed-count, ranged, delimited, and terminated values
- Equals-only options and optional option values
- Hyphen values, negative numbers, trailing positionals, and `--`
- Nested subcommands, aliases, inferred prefixes, and generated help
- Global options shared by nested subcommands
- Environment fallbacks overridden by explicit CLI values
- Requirements, conflicts, exclusivity, overrides, and argument groups
- Automatic help, version, usage, and close-name suggestions
- Static and dynamic completion for Bash, Zsh, Fish, and PowerShell
- [CLI compatibility checks](#cli-compatibility-checks) against saved release metadata

## Install

Requires Bun 1.4.5 or newer.

```sh
bun add @konstit/cli
```

## Quick start

```ts
import {
  colorFlag,
  command,
  count,
  flag,
  option,
  parsers,
  positional,
  type Infer,
} from '@konstit/cli';

const verbose = count('verbose', { global: true, short: 'v' });
const color = colorFlag('color');

const serve = command('serve', {
  about: 'Serve static files',
  version: '1.0.0',
  args: [
    option('port', parsers.range(1, 65_535, { integer: true }), {
      short: 'p',
      default: 3000,
    }),
    option('host', parsers.string, { default: '127.0.0.1' }),
    flag('open', { short: 'o' }),
    verbose,
    color,
    positional('root', parsers.string, { required: true }),
  ],
  handler: async ({ port, host, open, verbose, color, root }, { stdout }) => {
    // port: number; host: string; open: boolean
    // verbose: number; color: boolean; root: string
    await stdout(`Serving ${root} on ${host}:${port}\n`);
  },
});

type Args = Infer<typeof serve>;

process.exitCode = await serve.run();
```

Tuple order is preserved. A command schema is complete when `command()` returns. Add all arguments,
subcommands, relations, and the handler in its options object.

## Command configuration

`command(name, options)` accepts these fields:

| Field                         | Purpose                                                                 |
| ----------------------------- | ----------------------------------------------------------------------- |
| `version`                     | Text printed by `-V` and `--version`.                                   |
| `about`                       | Short help and completion description.                                  |
| `helpHeading`                 | Section heading for this subcommand in its parent's help and docs.      |
| `longAbout`                   | Extended help description.                                              |
| `author`                      | Author line in help.                                                    |
| `beforeHelp`                  | Text before generated help.                                             |
| `afterHelp`                   | Text after generated help.                                              |
| `examples`                    | Command lines with descriptions for help, Markdown, and man pages.      |
| `overrideUsage`               | Exact replacement for generated usage.                                  |
| `overrideHelp`                | Exact replacement for generated help.                                   |
| `aliases`                     | Parseable aliases hidden from help and completion.                      |
| `visibleAliases`              | Parseable aliases shown in help and completion.                         |
| `deprecated`                  | Replacement guidance emitted when the command is invoked.               |
| `deprecatedAliases`           | Deprecation messages keyed by declared aliases.                         |
| `args`                        | Argument tuple in parse order.                                          |
| `subcommands`                 | Subcommand tuple.                                                       |
| `defaultSubcommand`           | Canonical name of the child command selected when its name is omitted.  |
| `externalSubcommand`          | Optional resolver for an unrecognized command name.                     |
| `inferSubcommands`            | Accept an unambiguous name or alias prefix.                             |
| `argsOverrideSelf`            | Let the last occurrence replace a non-repeated option or ordinary flag. |
| `subcommandRequired`          | Require a subcommand and make its result non-optional.                  |
| `argsConflictWithSubcommands` | Reject explicit local arguments when a subcommand is selected.          |
| `defaultToHelp`               | Display help when no argument or subcommand is supplied.                |
| `disableHelpSubcommand`       | Disable the generated `help` subcommand.                                |
| `disableHelpFlag`             | Disable generated `-h` and `--help`.                                    |
| `disableVersionFlag`          | Disable generated `-V` and `--version`.                                 |
| `hide`                        | Hide this command from parent help and completion.                      |
| `requires`                    | Unconditional argument dependencies.                                    |
| `requiresGroup`               | Require a supplied member of a named group.                             |
| `requiresIf`                  | Conditional dependencies with optional total value counts.              |
| `requirementConditionInput`   | Choose supplied inputs or resolved values for conditional requirements. |
| `requiresValue`               | Require another argument with a specific parsed value.                  |
| `requiredIfAny`               | Dependencies activated by any matching condition.                       |
| `requiredIfAll`               | Dependencies activated by all matching conditions.                      |
| `requiredUnlessPresent`       | Require a target unless one alternative is present.                     |
| `requiredUnlessAll`           | Require a target unless all alternatives are present.                   |
| `overrides`                   | Clear a target when a source is explicitly supplied.                    |
| `defaultIf`                   | Supply a typed default when another argument matches.                   |
| `conflicts`                   | Mutually conflicting argument sets.                                     |
| `exclusive`                   | Arguments that conflict with other supplied arguments on this command.  |
| `groups`                      | Named argument groups and their relations.                              |
| `strictRelations`             | Reject direct contradictions between requirements and conflicts.        |
| `validate`                    | Synchronous validation of resolved arguments.                           |
| `camelCaseArgs`               | Use camelCase argument keys in the handler. Defaults to `false`.        |
| `handler`                     | Synchronous or asynchronous command callback.                           |
| `setup`, `cleanup`            | Optional lifecycle hooks for commands on the selected path.             |
| `enableJsonFlag`              | Add `--json` to serialize a structured handler result.                  |

Each field is optional. Duplicate primary argument and subcommand names are checked from literal
tuples. Alias collisions, invalid layouts, and widened configuration are checked at runtime.

## Parsing and running

`parse(argv)` parses an explicit array. It returns a parsed value or a successful help/version
display request. It throws `CliError` only for an expected CLI failure.

```ts
const outcome = serve.parse(['--port', '8080', '.']);

if (outcome.type === 'value') {
  console.log(outcome.value.port);
} else {
  process.stdout.write(outcome.output);
}
```

`tryParse(argv)` returns `{ ok: false, type: 'error', error }` for expected CLI failures. Unexpected
programming errors still throw.

### Repairing invalid commands

`repair(argv, options?)` returns up to five corrections in increasing edit count. Each candidate has
passed the normal parser with the supplied parse options. A valid invocation, help or version
request, or failure with no verified correction returns an empty array.

For the same number of edits, repairs and templates prefer closer spellings. Each inserted, deleted
or substituted character and each adjacent swap counts as one spelling change. The search compares
names and rejected values case-insensitively, adding up changes across misspelled fields. For
example, `--format=jsno` ranks `json` ahead of `text` even when `text` was declared first. Missing
values have no spelling preference. Ties keep declaration order. The public `cost` still counts argv
edits.

```ts
import {
  command,
  flag,
} from '@konstit/cli';

const report = command('report', {
  args: [flag('mapped'), flag('json'), flag('headers')],
  requires: [
    ['mapped', 'json'],
    ['mapped', 'headers'],
  ],
  handler: (args) => console.log(args),
});

const [choice,] = report.repair(['--mapped']);
// choice?.argv is ['--mapped', '--json', '--headers']
// choice?.cost is 2

process.exitCode = await report.run({ repair: 'suggest' });
```

Repair is opt-in. Choose how `run()` handles a failed parse:

- `repair: 'suggest'` appends numbered edits to the default text diagnostic and retains the failure
  exit code. A custom `formatParseError` controls its own output.
- `repair: 'interactive'` asks for a one-based choice on a terminal or through the supplied `prompt`
  callback. Choosing an `[edit]` entry prompts for each missing value in order. An invalid answer
  can be corrected without losing the others. Blank input cancels. JSON diagnostics and non-terminal
  runs without a callback fall back to suggestions.
- `repair: async choices => ...` lets an embedding return a **zero-based** index to run a candidate
  or `undefined` to cancel. Treat the callback's selection as authorization to run.

The search uses visible enum choices, literals, booleans, static parser completions and active
`requiresValue` rules. For example, if `--mapped` requires `--format=json`, the search can add the
option or correct an existing `--format text`. It skips sensitive inputs and dynamic providers.

Use `repairTemplates()` for missing inputs without known values. Each template describes one way to
complete the command. For example, a group that requires either a destination file or a bucket can
produce two templates. The `argv` preview keeps each placeholder in its final position. Supply
answers in `inputs` order, which can differ from token order around `--`.

```ts
import {
  command,
  option,
  parsers,
} from '@konstit/cli';

const save = command('save', {
  args: [
    option('output', parsers.string, { required: true, valueName: 'PATH' }),
    option('limit', parsers.integer, { required: true }),
  ],
});
const [template,] = save.repairTemplates([]);
// template?.argv is ['--output=<PATH>', '--limit=<LIMIT>']
if (template) {
  const answers = ['report 2026.csv', '100'];
  const argv = template.fill(answers);
  const result = template.validate(answers);
  if (result.type === 'value') {
    const limit: number = result.value.limit;
    console.log(argv, limit);
  }
}
```

`fill()` creates a fresh argv array. `validate()` returns the same typed result as `tryParse()` with
the original parsing options, including command-level validation. Both expect exactly one string per
input. For one input, `template.input` and `template.fill('value')` remain available. Each input
exposes `parse(raw)` for checking one answer. A value-dependent rule may introduce another
requirement once the real values are known. Interactive repair asks for confirmation of the
additional edits and keeps the answers already supplied.

Repairs can also change individual fields inside a token. For example, the following command keeps
the supplied host, offers each visible mode, and asks for the missing port.

```ts
const deploy = command('deploy', {
  args: [
    option(
      'server',
      parsers.object({
        host: parsers.string,
        mode: parsers.enum(['fast', 'safe']),
        port: parsers.integer,
      }),
    ),
  ],
});
const [server,] = deploy.repairTemplates(['--server=host=api,mode=fst']);
// server?.argv is ['--server=host=api,mode=fast,port=<PORT>']
server?.input.parse('8080'); // 8080
server?.fill('8080'); // ['--server=host=api,mode=fast,port=8080']
```

Lists, pairs, tuples, records, objects and arguments with `valueDelimiter` preserve valid
components, including aliases and their order. A missing list or record starts with one item.
Objects add only missing required fields. For a union, a separator that identifies one structured
alternative allows repair within that alternative. Otherwise the search uses whole-value choices.
Explicit whole-token completions on a parser wrapper take precedence.

Several inputs can share an argv index. A compound input's `offset` locates the placeholder in the
preview token in UTF-16 code units. Its `valuePath` identifies the field by name, pair side or
one-based position, starting with the item number for `valueDelimiter`. Interactive prompt callbacks
receive the same path. Use `input.parse()` to check individual answers, including enclosing
separators, and `template.validate()` to check the assembled command.

JSON diagnostics include `repairs` with `cost` and `edits`, and `repairTemplates` with `input`,
`inputs` and `edits` when available. Apply edits in order using zero-based indices. A `replace` edit
preserves the original inline `=value` suffix. A `set` edit replaces the entire token. Programmatic
`argv` arrays include original values and may contain secrets.

The search follows successive parse errors, correcting visible spellings, adding missing flags or
counters, and removing standalone conflicting long flags. It explores at most 64 new invocations to
a depth of six edits. Fixed-arity options and positionals can resume after partially supplied
values. A compound token counts as one edit with up to six unresolved components. The search skips
argument-file expansion mode and literal tails. Review the proposed changes, since a valid command
may have different effects. Parsers, validators and external command resolvers can run multiple
times. Keep them free of side effects. Search never calls handlers or lifecycle hooks.

### Argument files

Pass `argumentFiles: true` to `parse()`, `tryParse()`, `run()`, or `invoke()` to expand `@path`
tokens in place. A CLI that calls `await cli.run({ argumentFiles: true })` accepts `tool @args.txt`.
Each line of the UTF-8 file supplies one argument. Spaces, quotes, and empty lines are literal. Use
`@@` to pass a literal leading `@`.

Paths on argv are relative to the working directory. Nested references are relative to the including
file and may be nested up to 32 levels. Expansion happens before parsing, including for tokens after
`--`. A diagnostic for a token from a file identifies its file and line. Its `tokenIndex` points to
the original `@path` token on argv.

Dynamic shell completion expands file references before the word being completed. Pass
`argumentFiles: true` to `resolveDynamicCompletion()` for the same behavior when calling it
directly.

### Running commands

`run()` reads `Bun.argv.slice(2)`, writes displays and parse failures, invokes the deepest selected
handler, and returns an exit code. Pass an explicit array to `run(argv)` for tests or embedding.
Pass `run({ color: true })` or `run({ color: false })` to control styling.

Set `parseErrorExitCode` to choose the status returned for parse failures:

```ts
process.exitCode = await serve.run({ parseErrorExitCode: 1 });
```

The option accepts integers from `1` to `255` and defaults to the error's `exitCode` (`2`). Handler
exit codes, including `2`, pass through unchanged; help, version, and completion return `0`. Handler
exceptions still propagate. The original `CliError` is unchanged.

`run()` parses each normal invocation once and handles shell completion requests before normal
argument validation. Together with `argsConflictWithSubcommands: true`, this supports a single
command tree for root operations and maintenance subcommands.

To inspect a parse result before dispatch, pass the result from the same command's `parse()` or
`tryParse()` to `runParsed()`:

```ts
const result = serve.tryParse(['--port', '8080', '.']);
if (result.type === 'value') {
  console.log('Selected port:', result.value.port);
}
process.exitCode = await serve.runParsed(result, { parseErrorExitCode: 1 });
```

`runParsed()` runs the deepest selected handler or writes the stored help, version, or error output.
It reuses parsed values and inherited globals without parsing or applying environment fallbacks
again. Its `RunParsedOptions` accepts `stdin`, `stdout`, `stderr`, `output`, `lsColors`, `color`,
`signal`, `diagnostics`, `onWarning`, `formatParseError`, and `parseErrorExitCode`. The `color`
option controls output styling while preserving resolved argument values. Use `run()` for executable
entry points that detect shell completion requests.

Use `formatParseError` on either method to render a text diagnostic. The runner awaits one write to
`stderr` with one final newline and returns the usual parse status. The callback receives the
redacted `CliError` for sensitive arguments and environment or configuration values. JSON
diagnostics and handler failures bypass the callback.

```ts
process.exitCode = await serve.run({
  formatParseError: ({ message, commandPath }) =>
    `${message}\nRun '${commandPath.join(' ')} --help' for usage.`,
});
```

Each command path that can be selected by `run()` needs a handler. Set `subcommandRequired: true`
when only subcommands are runnable.

### Lifecycle hooks

`setup` hooks run from the root to the selected command, then the selected handler runs. Cleanup
hooks run in reverse order, including after a handler failure. If a setup hook fails, the runner
cleans up scopes it already entered. Hooks run only when executing a successfully parsed command.

Use `hookToken<T>()` with `provide()` and `get()` to share typed values within one invocation.

```ts
import {
  command,
  hookToken,
} from '@konstit/cli';

const started = hookToken<number>('start time');
const cli = command('tool', {
  setup: ({ provide }) => provide(started, Date.now()),
  subcommands: [
    command('status', {
      handler: async (_args, { get, stdout }) => {
        await stdout(`Elapsed: ${Date.now() - get(started)} ms\n`);
      },
    }),
  ],
});
```

### JSON command results

Set `enableJsonFlag: true` on the command that accepts `--json`. When the flag is supplied, the
runner suppresses writes made through `context.stdout` and the stdout methods of `context.output`,
then writes the structured object or array returned by the handler as one JSON document. Writes to
stderr continue. A numeric return value remains an exit code, and a handler that returns no value
exits successfully with no payload.

```ts
const status = command('status', {
  enableJsonFlag: true,
  handler: async (_args, { stdout }) => {
    await stdout('Ready\n');
    return { ready: true };
  },
});
```

`status` prints `Ready`, and `status --json` prints `{"ready":true}`. Declare the flag on each
subcommand that should accept it after the subcommand name.

### Interactive option prompts

Declare `prompt: true` or a prompt message on a scalar option. Enable terminal prompts with `run({
interactive: true })`. They use terminal input and stderr. For tests and embedded invocations, pass
a `prompt` callback to `run()` or `invoke()`. The callback receives the argument name, command path,
message, and sensitivity. Supply this callback for sensitive values so the caller can use a private
input method.

```ts
const login = command('login', {
  args: [option('user', parsers.string, { required: true, prompt: 'Username' })],
  handler: async ({ user }, { stdout }) => stdout(`Signed in as ${user}\n`),
});

await login.run({ interactive: true });
```

Prompt answers use the configured parser and validation rules. `getValueSource()` returns `'prompt'`
for a value supplied by a prompt. If a CLI override clears an optional value, the runner skips its
prompt. For example, with `overrides: [['reset', 'profile']]`, `--reset` leaves the profile at its
default or absent value. An explicit `--profile` without its required value still prompts because
the parser must finish reading the option before it applies overrides.

### Handler input and output

Set `camelCaseArgs: true` on a command to convert snake_case and kebab-case argument names in its
handler. For example, an argument declared as `max-value` or `max_value` is available as
`args.maxValue`, with the inferred TypeScript type. CLI spellings, config keys, validation, and
parse results use their usual names. Each subcommand controls the option for its own handler. A
command definition that maps more than one argument to the same handler key throws.
`getValueSource()` and `getConfigValueFile()` accept the handler's converted keys or the original
argument declaration.

Use `InferHandlerArgs<typeof serve>` for an external handler's argument parameter. It follows the
selected command's casing and direct invocation requirements. Nested values keep their own keys.
`Infer<typeof serve>` still describes the parse result, including possible subcommand selections. If
`camelCaseArgs` can be either true or absent, narrow the two possible handler shapes with a key
check such as `'maxValue' in args`.

When the function signature refers to the command being initialized, give the forwarding callback an
explicit return type to avoid circular inference.

```ts
const scan = command('scan', {
  camelCaseArgs: true,
  args: [option('max-value', parsers.integer, { required: true })],
  handler: (args): void => runScan(args),
});

function runScan(args: InferHandlerArgs<typeof scan>): void {
  console.log(args.maxValue);
}
```

Handlers can read `context.stdin` as a `ReadableStream<Uint8Array>`. It uses process stdin by
default. Pass a byte stream in `stdin` to either `run()` or `runParsed()` to supply input for that
invocation.

```ts
const echo = command('echo', {
  handler: async (_args, { stdin, stdout }) => {
    await stdout(await new Response(stdin).text());
  },
});

await echo.run({ argv: [], stdin: new Blob(['hello\n']).stream() });
```

Handlers receive `context.signal`. Pass an `AbortSignal` to `run()` or `runParsed()` to control
cancellation for that invocation. A handler can pass the signal to APIs such as `fetch()` or check
it with `signal.throwIfAborted()`. The handler decides how to respond to cancellation, including
when the signal is already aborted on entry. Without a supplied signal, the handler receives a
fresh, un-aborted signal.

```ts
const controller = new AbortController();
const running = importer.run({ argv: [], signal: controller.signal });
controller.abort();
const exitCode = await running;
```

Handlers can `await context.stdout(chunk)` and `await context.stderr(chunk)`. Both methods return
`Promise<void>` and write the exact string, including trailing whitespace. Supply a newline when
writing a line. Pass `stdout` and `stderr` callbacks to either runner to capture or redirect those
same chunks. An `OutputWriter` can return synchronously or return a promise, including a promise for
a byte count. Await each write before producing the next chunk when streaming output.

`run()` and `runParsed()` finish their own writes before returning an exit code. Deprecation
warnings finish in order before a handler runs or a parse error is printed. `run()` also waits for
dynamic completion output. A writer that throws or rejects propagates its error to the awaiting
caller.

Throw `CommandFailure` from a handler to report an expected execution failure. `run()` and
`runParsed()` write its message to the configured `stderr` sink, add a newline when needed, and
return its exit code. `invoke()` captures the message in `stderr` and `writes`. The exit code
defaults to `1` and must be an integer from `1` to `255`. A third argument such as `{ cause: error
}` preserves the original failure without including it in text or JSON diagnostics.

```ts
import { CommandFailure } from '@konstit/cli';

// Inside a handler.
throw new CommandFailure('Input file is missing.', 3);
```

Handlers also receive immutable `output` and `style` objects.

```ts
const importer = command('import', {
  handler: async (_args, { output, style, stdout, stderr }) => {
    output.info('Starting import');
    await stdout(`${style('Imported', { color: 'green', bold: true })}\n`);
    const filename = style.path('/data/report.csv', {
      label: 'report.csv',
    });
    output.info('Processed %s', filename);
    await stderr('Additional details\n');
  },
});
```

The `output` methods print strings verbatim and pretty-print other values with `Bun.inspect`. If the
first argument is a format string, it can use `%s`, `%d`, `%i`, `%f`, `%j`, `%o`, `%O`, `%c`, and
`%%`. Each call writes synchronously, appends one newline, and returns `void`. `log`, `debug`, and
`info` use stdout. `warn` and `error` use stderr. Defaults write directly to the standard stream,
completing partial writes before returning. Write failures throw during the call. When color is
enabled, `Bun.inspect` highlights values and `error` also styles the message in red (`#dc2626`).

Use the runner's `output` option to configure synchronous output sinks.

```ts
const messages: string[] = [];
await importer.run({
  argv: [],
  output: {
    stdout: (chunk) => messages.push(chunk),
    stderr: (chunk) => messages.push(chunk),
  },
});
```

`SyncOutputWriter` accepts a return value of `void` or `number`. The runner's separate awaitable
`stdout` and `stderr` callbacks handle help, version, parse errors, deprecation warnings, and
completion. Await a raw write before a subsequent `output` call when their order matters.

`style(text, options)` formats a string without writing it. `StyleOptions` accepts CSS `color` and
`background`, boolean `bold`, `dim`, `italic`, `underline`, and `inverse`, and `stream: 'stdout' |
'stderr'` (default stdout). Nested calls restore the enclosing style after inner segments, and
styles close around line endings. Invalid CSS colors throw even when styling is disabled; otherwise
disabled styling returns the input verbatim.

Color precedence is `NO_COLOR`, an explicit parsed color mode, the runner's `color` option, then the
destination's TTY status and `TERM`. Injected writers default to plain output. Raw styling uses the
selected awaitable writer's policy. The `output` methods detect color independently for their
synchronous stdout and stderr sinks. Forced color uses truecolor; automatic styling uses the
destination's color depth. `runParsed()` retains explicit color switches from the stored result and
resolves automatic styling against the execution's destinations.

`style.link(url, options?)` formats an absolute URL as a clickable link in terminals that support
OSC 8. Pass a URL string or a `URL` object. The visible text defaults to the URL. Set `label` to
show different text and `stream` to use stderr's styling settings. When styling is disabled,
`link()` returns the visible text directly.

```ts
const docs = style.link('https://example.com/docs', { label: 'Documentation' });
await stdout(`${docs}\n`);
```

`style.file(path, options?)` formats filenames synchronously without filesystem access.
`style.path(path, options?)` returns a `string` and inspects the path with `lstatSync()`, following
symlink targets with `statSync()` when needed. Both support `stream` and a display `label`. Matching
always uses the input path's basename. `file()` also accepts numeric `FileStat` metadata (`mode`,
optional `nlink`), including Node `Stats`, through `stats` and `targetStats`. Omitted `stats` uses
regular-file suffix rules; `stats: null` means a missing path. For a symlink, `targetStats: null`
means broken and omission means unknown.

Pass `lsColors` to either runner to override `LS_COLORS`, for example `lsColors:
'di=01;34:ln=target:*.csv=38;5;114'`. The setting is snapshotted per execution and parsed on first
use. `false`, empty, or unset settings produce plain filenames. Disabled styling or absent active
rules avoid filesystem access. Missing paths and broken links receive their corresponding styles.
Other filesystem errors throw during `path()`.

Supported rules include common GNU file types, setuid/setgid, executables, multiple hard links,
sticky/world-writable directories, suffixes, and `ln=target`. Permission and type rules take
precedence over suffixes; later matching suffixes take priority, using GNU's ASCII case matching.
Indexed and RGB ANSI colors are retained. Escaped delimiters are decoded; malformed and unsupported
entries are skipped. Custom terminal-control wrappers and platform-specific capability lookup are
outside this API.

Use `renderHelp()` and `renderUsage()` when output must be generated without parsing arguments.

Expected failures expose structured details through `CliError`: `kind`, `argumentName`,
`commandPath`, `tokenIndex`, `occurrence`, `valuePath`, `suggestions`, and `relatedArguments`,
alongside the existing message, rendered `output`, and `exitCode`. `tokenIndex` is zero-based in the
original argv array, including across nested subcommands. It is absent when no input token caused
the error, such as a missing required argument or an invalid environment/configuration value. The
path and suggestion arrays are immutable copies. An invalid repeatable option value can include its
one-based `occurrence`. A nested failure identifies the failing component in `valuePath`, ordered
from the outermost parser inward. A whole-value failure has no inner path. The runner omits raw
input longer than 256 UTF-16 code units from the diagnostic prefix. Custom parsers control their own
error messages.

```ts
const result = serve.tryParse(['--port', 'invalid', '.']);
if (result.type === 'error') {
  console.log(result.error.argumentName); // port
  console.log(result.error.tokenIndex); // 1
  console.log(result.error.commandPath); // ['serve']
}
```

Set `diagnostics: 'json'` on `run()`, `runParsed()`, or `invoke()` to emit one JSON object per line
on stderr. The `type` field is `parse-error`, `command-failure`, or `warning`. Parse errors include
`kind`, `message`, `commandPath`, `exitCode`, and any applicable argument and token details. Command
failures include the message, command path, and exit code. Deprecation warnings include their kind,
target, name, message, and command path. An `onWarning` callback still receives warnings in place of
stderr output. Help, version, and handler writes keep their usual formats.

### Streaming batches of records

Use `writeBatches()` when an async iterable yields arrays of records. The serializer returns each
complete record synchronously, including any quoting, separators, or line endings. This example
writes JSON Lines to the handler's stdout.

```ts
import {
  command,
  writeBatches,
} from '@konstit/cli';

async function* pages() {
  yield [{ id: 1 }, { id: 2 }];
  yield [{ id: 3 }];
}

const list = command('list', {
  handler: (_args, { stdout }) =>
    writeBatches(pages(), {
      write: stdout,
      serialize: (row) => `${JSON.stringify(row)}\n`,
      brokenPipe: 'stop',
    }),
});
```

`writeBatches()` buffers the serialized strings and awaits each write before serializing another
record or requesting the next batch. It flushes when the accumulated text reaches `bufferSize` and
at the end of each batch. Empty output produces no writes. The threshold defaults to 65,536 UTF-16
code units (`string.length`) and must be a positive safe integer. A chunk can exceed the threshold
because the helper keeps each record intact.

By default, writer failures reject the returned `Promise<void>`. Use `brokenPipe: 'stop'` for
commands that should succeed when a downstream reader such as `head` closes the pipe. If the writer
throws or rejects with `code: 'EPIPE'`, the helper stops consuming records and closes the iterator.
Other write errors and all input, serialization, and cleanup errors still propagate.

## Testing commands

`invoke(cli, argv)` from `@konstit/cli/testing` runs a command in process with the supplied
arguments. It captures both the runner's messages and writes from the handler's `output`, `stdout`,
and `stderr` APIs.

```ts
import { invoke } from '@konstit/cli/testing';

const { exitCode, stdout, stderr, writes } = await invoke(cli, ['--help']);
```

Pass a byte stream in the optional third argument to supply input to `context.stdin`.

```ts
const result = await invoke(echo, [], {
  stdin: new Blob(['hello\n']).stream(),
});
```

Pass `config` in the same options object to supply a `CommandConfig` for one invocation. The runner
applies its usual configuration precedence.

```ts
const result = await invoke(serve, [], {
  config: { values: { port: '8080' } },
});
```

Pass `env` in the same options object to supply environment variables for the invocation. An empty
map gives the test an empty environment.

Pass `signal` to test cancellation or `diagnostics: 'json'` to capture framework diagnostics as
newline-delimited JSON on stderr. Pass `formatParseError` and `parseErrorExitCode` to exercise the
same text formatting and exit status as the command's `run()` method.

`stdout` and `stderr` contain the concatenated text for each stream. Each item in `writes` has a
`stream` and a `chunk`, preserving the order and boundaries of individual writes across both
streams. Unexpected handler exceptions reject the invocation.

## Configuration and value sources

Pass `env` to `parse()`, `tryParse()`, `run()`, or `invoke()` to control the environment for that
invocation. If omitted, the CLI reads `Bun.env`. A supplied map replaces `Bun.env` for the CLI's own
reads, including variables bound to arguments and `NO_COLOR`, `TERM`, and `LS_COLORS` where
applicable. Missing keys and `undefined` values are unset. The CLI leaves `Bun.env` untouched.

```ts
const env = { PORT: '8080' };
const parsed = cli.parse([], { env });
const exitCode = await cli.run({ argv: [], env });
```

Pass a `CommandConfig` tree as `config` in the same options object to supply values below CLI and
environment values.

```ts
const result = cli.parse([], {
  config: {
    values: { host: '127.0.0.1', verbose: 1 },
    subcommands: {
      serve: { values: { port: '8080' } },
    },
  },
});
```

### Typed configuration

Use `satisfies InferConfig<typeof cli>` to check inline configuration while keeping its inferred
literal types. All entries are optional. Each subcommand accepts its own arguments and the global
arguments of its ancestors. Use canonical names even when the command defines aliases or uses
`camelCaseArgs`. Only the root accepts `$schema`.

```ts
import {
  command,
  count,
  flag,
  option,
  parsers,
  type InferConfig,
} from '@konstit/cli';

const cli = command('tool', {
  args: [count('verbose', { global: true })],
  subcommands: [
    command('serve', {
      args: [option('port', parsers.integer), flag('watch')],
    }),
  ],
});

const config = {
  values: { verbose: 1 },
  subcommands: {
    serve: { values: { verbose: 2, port: '8080', watch: true } },
  },
} satisfies InferConfig<typeof cli>;

const result = cli.parse(['serve'], { config });
```

Flags take booleans and counters take numbers. Options and positionals take raw strings or readonly
string arrays, including when the parser returns a number, a boolean, or an object. Runtime checks
still enforce parser rules, counts and arity. Use `validateConfig()` for data loaded from files.

### Configuration files

Use `loadConfig(path)` to read a UTF-8 JSON file and pass its config to the runner. The helper
accepts a path string or file `URL` and reports read, JSON syntax, and config structure errors with
the file name.

```ts
import {
  generateConfigSchema,
  loadConfig,
} from '@konstit/cli';

const config = await loadConfig('./tool.json');
const exitCode = await cli.run({ config });

const schema = generateConfigSchema(cli);
await Bun.write('./tool.schema.json', `${JSON.stringify(schema, null, 2)}\n`);
```

Use `loadConfigs(paths)` to load an explicit list of JSON config files in increasing priority order.
Each later file replaces earlier values at the same command path and argument key. Arrays are
replaced as a whole, child command nodes are merged recursively, and the last supplied `$schema`
wins. For inherited globals, configuration at the deepest selected command still wins across command
scopes.

```ts
import {
  getConfigValueFile,
  loadConfigs,
} from '@konstit/cli';

const config = await loadConfigs(['./user.json', './project.json', './local.json']);
const result = cli.parse(['serve'], { config });
if (result.type === 'value') {
  console.log(getConfigValueFile(result.value, 'host'));
}
```

`getConfigValueFile(parsedValue, argumentName)` reports the path passed to `loadConfig()` or
`loadConfigs()` for a winning config value. For a file URL it returns the URL string. It also
accepts an argument declaration, including for an inherited global on a nested parsed value. The
result is `undefined` for sensitive arguments, inline config, and values supplied by other sources.

`generateConfigSchema(cli)` returns a draft 2020-12 JSON Schema for the command tree. It lists
canonical config keys, inherited global arguments, and the raw JSON value types each key accepts. It
also describes enum spellings and arity where JSON Schema can express those constraints. The runner
checks parsed values, arity, and relations when it uses the config.

Use `validateConfig(cli, config)` to check every configured branch, including subcommands the
current invocation would leave inactive. The result contains `valid` and a list of issues with a
`kind`, `path`, `commandPath`, and `message`. It checks keys, supplied values, and arity without
requiring missing values that can come from argv, the environment, or defaults. Command relations
and custom command validators run during normal parsing. Malformed config structure raises a
`TypeError`. Invalid values are reported by key and path. Parser messages are omitted because they
can contain config data.

```ts
import {
  loadConfig,
  validateConfig,
} from '@konstit/cli';

const { issues } = validateConfig(cli, await loadConfig('./tool.json'));
for (const issue of issues) {
  console.error(`${issue.path.join('.')}: ${issue.message}`);
}
```

Add an optional top-level `$schema` string to associate a config file with the generated schema. The
loader preserves this field as metadata.

```json
{
  "$schema": "./tool.schema.json",
  "values": { "host": "127.0.0.1", "verbose": 1 }
}
```

Configuration keys use canonical argument and subcommand names. Each `config.values` entry must be a
string, a readonly string array, a boolean, or a nonnegative safe integer. Value options and
positionals accept strings or string arrays; each raw item goes through the argument parser after
delimiter splitting and arity checks. Flags accept booleans, and counters accept nonnegative integer
counts. Parser errors, too many values, and relations use the same validation as CLI input. A
lower-priority configuration value is parsed only when no CLI or environment value wins, so an
invalid configuration fallback does not hide a valid higher-priority value.

For a repeatable argument, a string array is one flat sequence of values. A fixed `numArgs` must
divide that sequence into complete occurrences; for a ranged `numArgs`, the sequence must be
partitionable into occurrences whose counts are within the configured range. For example, eight
values satisfy a repeatable `{ min: 4, max: 5 }` argument (4 + 4), while six values do not.

Configuration for the selected command tree is applied; values under another valid subcommand are
retained in the config object but are not parsed for that invocation. For an inherited global
argument, configuration at the deepest selected command wins among configuration entries. CLI and
environment values still take priority over every configuration entry. Unknown argument or
subcommand keys produce a structured CLI error. Malformed configuration nodes produce a `TypeError`.

Values are resolved in this order: CLI, environment, configuration, then the argument default. A
higher-priority repeated value replaces lower-priority collections. `getValueSource(parsedValue,
argumentName)` returns the source of the final value (`'cli'`, `'env'`, `'config'`, or `'default'`);
you can also pass the original argument declaration instead of its name. Absent optional arguments
return `undefined`.

`NO_COLOR` is a source exception for `colorFlag()`: when the variable is present, the final color
value is `false` and its source is reported as `'env'`, even when the CLI or configuration supplied
the color switch.

Source metadata is attached to the parsed object identity and is preserved by `runParsed()`. For an
inherited global, pass its original argument declaration to look it up on the root parsed value or
on each selected nested `subcommand.args` object, even when that object also has local arguments.
The global value is owned by its declaring command. A spread or clone creates a new object without
source metadata.

## Subcommands

### Default and external subcommands

Set `defaultSubcommand` to the canonical name of a declared child. Explicit subcommand names,
aliases, and inferred subcommand prefixes still select their matching child. Parent options work
before the implicit child starts. `tool --help` still shows the parent's help, which marks the
default child. Standalone scripts and dynamic completion offer the default child's options and
values when its name is omitted. Explicit subcommands remain available as completion candidates.

Set `externalSubcommand` to a synchronous `(name, argv)` resolver that returns a command created by
`command()`. The resolver receives the unrecognized name and the remaining argument tokens. Return
`undefined` to report the normal unknown-command diagnostic. A resolved command can declare its own
arguments and handler. TypeScript preserves the returned command's argument types when the resolver
returns concrete command declarations.

```ts
const clone = command('clone', {
  visibleAliases: ['copy'],
  aliases: ['cp'],
  args: [positional('url', parsers.string, { required: true }), flag('bare')],
  handler: ({ url, bare }) => {
    console.log(`clone ${url}${bare ? ' --bare' : ''}`);
  },
});

const commit = command('commit', {
  args: [option('message', parsers.string, { short: 'm', required: true })],
  handler: ({ message }) => {
    console.log(`commit: ${message}`);
  },
});

const cli = command('repo', {
  subcommands: [clone, commit],
  inferSubcommands: true,
  subcommandRequired: true,
});

process.exitCode = await cli.run();
```

The `subcommand` result is a union discriminated by its canonical `name`. Without
`subcommandRequired: true`, it also includes `undefined`. Visible aliases appear in help and
completion. Hidden aliases affect parsing only. `repo help clone` renders nested help.

### Local arguments that conflict with subcommands

Set `argsConflictWithSubcommands: true` when a command's local arguments are only meaningful without
a subcommand. The setting defaults to `false`.

```ts
const cli = command('demo', {
  argsConflictWithSubcommands: true,
  args: [flag('dry-run', { short: 'n' })],
  handler: (args) => {
    console.log('build dry-run:', args['dry-run']);
  },
  subcommands: [
    command('clean', {
      args: [flag('dry-run', { short: 'n' })],
      handler: (args) => {
        console.log('clean dry-run:', args['dry-run']);
      },
    }),
  ],
});

process.exitCode = await cli.run();
```

```sh
demo -n       # Runs build with dry-run enabled
demo clean -n # Runs clean with dry-run enabled
demo -n clean # ArgumentConflict; no handler runs
```

The constraint rejects explicitly supplied local flags, counts, options, and positionals when that
command selects a subcommand. An explicit occurrence counts even if its value is `false`, empty,
equal to its default, omitted for an option with optional values, or later cleared by an `overrides`
relation. Defaults, absent arguments, and environment fallbacks do not cause conflicts. Global
options remain available before and after subcommands.

The setting applies only to the command that declares it. Enable it on nested commands
independently. Subcommand aliases and inferred prefixes follow the same rule. Tokens consumed as
positional values after `--` or by a trailing positional do not select subcommands. Help and version
requests retain their normal display behavior.

`parse()` throws a `CliError` with `ErrorKind.ArgumentConflict`; `tryParse()` returns that error,
and `run()` reports it and returns exit code `2` by default without calling a handler. Existing
required-argument and relation checks still run. Use `required: 'without-subcommand'` for local
arguments that are required only when their command runs directly.

### Arguments required for direct invocations

```ts
const profile = option('profile', parsers.string, {
  global: true,
  required: true,
});

const tool = command('tool', {
  args: [profile, option('input', parsers.string, { required: 'without-subcommand' })],
  handler: ({ input }, ctx) => {
    ctx.output.log(input); // input is string
  },
  subcommands: [
    command('clean', {
      handler: (_args, ctx) => {
        ctx.output.log(ctx.global(profile)); // profile is string
      },
    }),
  ],
});
```

`tool --profile dev --input data.csv` runs the parent handler, and `tool clean --profile dev` runs
the child with the required global. When a child is selected, a local argument with this setting can
be absent. Supplied values and argument relations still apply. This setting is for local options and
positionals. Use `required: true` on required globals.

In a successful parse and in `validate`, checking for `subcommand === undefined` narrows `input` to
`string`. The subcommand branch allows `string | undefined`. The parent handler receives the
direct-invocation shape.

## Arguments

Argument configuration is always last. Value arguments keep their parser in the second position.

```ts
const verbose = count('verbose', {
  global: true,
  short: 'v',
  describe: 'Increase verbosity',
});

const color = option('color', parsers.enum(['auto', 'always', 'never']), {
  global: true,
  default: 'auto',
});
```

All argument kinds accept `describe`, `helpHeading`, `env`, `hide`, `sensitive`, and `deprecated`.
For value arguments and counters, `env` parses the variable content. For flags, `env` tests whether
the variable exists. An empty value counts as present. Named arguments also accept `global`,
`short`, `long`, `aliases`, and `deprecatedAliases`.

Short flags and counters can share a token. The first option that accepts a value takes the rest of
the token, with an optional leading `=`. For example, `-vvpsrc` and `-vvp=src` both increment the
`-v` counter twice and pass `src` to `-p`.

Terminal help lists an option's active long aliases. Aliases listed in `deprecatedAliases` are
omitted from help and emit a warning when used.

Set `helpHeading` to group arguments under a named heading in terminal help, Markdown, and man
pages. For example, assign `helpHeading: 'Output'` to format and destination options. The argument
metadata returned by `describeCommand()` includes the configured heading.

Set `sensitive: true` for values such as tokens or passwords. Parser failures identify the argument
and hide the raw value and parser error details. Help, Markdown, man pages, and `describeCommand()`
omit sensitive defaults and parser value listings. Static and dynamic completions omit automatic
parser suggestions for sensitive arguments. Explicit `complete` callbacks still control their own
output. Handlers receive the parsed values as usual.

```ts
const token = option('token', parsers.string, {
  env: 'API_TOKEN',
  sensitive: true,
  valueName: 'TOKEN',
});
```

```ts
const ci = flag('ci', { env: 'CI' });
// CI exists: true; CI is absent: false

const color = colorFlag('color');
// Adds --color and --no-color and returns a resolved boolean.
```

`colorFlag()` is global. `NO_COLOR` presence disables color, including when `--color` is present.
Using both switches is an argument conflict. Without a switch, handler and help output use stdout
TTY detection, errors use stderr TTY detection, and `TERM=dumb` disables color. Explicit switches
override terminal detection. The handler receives only the resolved boolean.

Value options and positionals accept:

| Field                  | Purpose                                                         |
| ---------------------- | --------------------------------------------------------------- |
| `valueName`            | Label shown in usage and help.                                  |
| `valueHint`            | `file` or `directory` path completion.                          |
| `complete`             | Dynamic completion provider.                                    |
| `required`             | Require the argument occurrence.                                |
| `default`              | Value used when the argument is absent.                         |
| `defaultValues`        | Typed values used when a collection argument is absent.         |
| `repeatable`           | Append occurrences into a readonly array.                       |
| `numArgs`              | Fixed count or `{ min, max? }` value range.                     |
| `valueDelimiter`       | Split each raw value by one character.                          |
| `valueTerminator`      | Stop collecting values at a token.                              |
| `allowHyphenValues`    | Accept values that begin with `-`.                              |
| `allowNegativeNumbers` | Accept negative numeric values while preserving option parsing. |

Options also accept `defaultMissing`, `requireEquals`, `unique`, and `uniqueBy`. Positionals also
accept `trailingVarArg`, `literal`, `joinWith`, and `output`. Flags accept `negated`. Counters use
their occurrence count as the output value. `colorFlag()` provides the paired color policy.

```ts
const port = option('port', parsers.integer, {
  short: 'p',
  long: 'port',
  aliases: ['listen-port'],
  required: true,
  describe: 'Port to listen on',
  valueName: 'PORT',
  env: 'PORT',
}); // number

const tag = option('tag', parsers.string, { repeatable: true });
// readonly string[], empty when absent

const colorMode = option('color', parsers.string, {
  numArgs: { min: 0, max: 1 },
}); // string | undefined

const pair = option('pair', parsers.string, { numArgs: 2 });
// readonly [string, string] | undefined

const points = option('point', parsers.integer, {
  numArgs: 2,
  repeatable: true,
}); // readonly number[]

const file = positional('file', parsers.string, { required: true });
const cache = flag('cache', { negated: true });
const verbosity = count('verbose', { short: 'v' });
```

An argument's `default` applies when the whole argument is absent. It must match the parser output.
[Object field defaults](#objects) apply within a supplied token. Use an explicit `parsers.string`
when a string option or positional needs configuration.

Set `unique: true` on a repeatable option to reject duplicate parsed values. The option still
returns a readonly array in input order. Enum aliases and case-insensitive spellings that resolve to
the same canonical value count as duplicates. The check applies to CLI input, environment variables,
config, and defaults. It uses JavaScript `Set` equality, so objects compare by reference. TypeScript
also checks repeated string literals in `defaultValues` tuples with up to 128 entries, including
canonical enum values.

```ts
const mode = option('mode', parsers.enum(['fast', 'safe']), {
  repeatable: true,
  unique: true,
  defaultValues: ['safe'],
}); // readonly ('fast' | 'safe')[]
```

Use `uniqueBy` to compare a selected key while preserving the original parsed values and their
order. For example, reject repeated header names regardless of case or value.

```ts
const header = option('header', parsers.keyValue, {
  repeatable: true,
  uniqueBy: ({ key }) => key.toLowerCase(),
});
// --header Accept=json --header accept=xml fails validation.
```

The selector receives one parsed value at a time and must return a primitive key synchronously. Keys
use JavaScript `Set` equality. The check runs on the resolved collection, including defaults, and on
supplied values in `validateConfig()`. A duplicate key or selector failure produces an invalid-value
diagnostic without exposing the key. Use either `unique: true` or `uniqueBy` on a repeatable option.
Command metadata reports `unique: true` for both and omits the selector.

Use `defaultValues` for repeatable arguments or arguments that collect multiple values. The values
must match the parser output and configured arity. `default` continues to mean one parsed value,
including when a custom parser returns an array. `default` and `defaultValues` cannot be combined.

```ts
const serve = command('serve', {
  args: [
    option('mode', parsers.enum(['development', 'production']), {
      default: 'development',
    }),
    option('port', parsers.integer, { default: 3000 }),
    option('tags', parsers.string, {
      repeatable: true,
      defaultValues: ['local', 'debug'],
    }),
  ],
  defaultIf: [{ source: 'mode', equals: 'production', target: 'port', value: 443 }],
  argsOverrideSelf: true,
});
```

Conditional defaults use parsed values. Omit `equals` to match an argument explicitly supplied
through CLI, environment, or configuration. With `equals`, the source may also come from a default;
a collection matches if any item is equal. The first matching rule for each target wins.
Dependencies are resolved before their targets, and cyclic rules are rejected when creating the
command. Precedence is CLI, environment, configuration, conditional default, then unconditional
default. Both forms of default report the source `'default'`. For collection targets, the rule's
`value` is the complete collection. Defaults do not count as explicit occurrences for required
arguments or argument relations.

`argsOverrideSelf: true` makes the last CLI occurrence of a non-repeatable option or flag replace
its earlier value. A multi-value occurrence replaces the entire earlier collection. Repeatable
arguments still append and counters still increment. Inherited global options use the setting of
their declaring command. The default setting continues to reject duplicate non-repeatable
occurrences. Paired `colorFlag()` switches retain their conflict behavior.

### Advanced value collection

```ts
const run = command('run', {
  args: [
    option('features', parsers.string, {
      repeatable: true,
      valueDelimiter: ',',
    }),
    option('define', parsers.string, {
      numArgs: { min: 1, max: 4 },
      valueTerminator: ';',
    }),
    option('config', parsers.string, { requireEquals: true }),
    option('color', parsers.string, { defaultMissing: 'auto' }),
    option('offset', parsers.integer, { allowNegativeNumbers: true }),
    option('pattern', parsers.string, { allowHyphenValues: true }),
    positional('command', parsers.string, { trailingVarArg: true }),
  ],
});
```

- `--features a,b --features c` returns `['a', 'b', 'c']`.
- `--config=file.json` is accepted. `--config file.json` is rejected.
- `--color` uses `auto`; `--color=always` uses `always`.
- A trailing positional captures tokens such as `--inspect` without `--`. It must be the last
  positional. Named arguments can appear after it in `args`. TypeScript checks literal argument
  tuples, and runtime validation also checks widened arrays and JavaScript input.

Set `literal: true` with `trailingVarArg: true` to start capture as soon as the trailing positional
is next. Options, flags, subcommand names, `--`, and value terminators then enter the positional as
values, including on the first token. Use `parsers.string` without a delimiter to keep each token as
one string.

```ts
const wrap = command('wrap', {
  args: [
    flag('verbose', { short: 'v' }),
    positional('program', parsers.string, { required: true }),
    positional('args', parsers.string, { trailingVarArg: true, literal: true }),
  ],
});
```

`wrap -v node --help -v` sets `verbose` to `true`, `program` to `node`, and `args` to `['--help',
'-v']`. When the literal tail is the only positional, it captures from the first token of that
command.

Set `valueTerminator: '--'` on a positional to advance to the next positional when `--` ends option
parsing. This lets a variadic positional leave slots unfilled before the delimiter.

```ts
const diff = command('diff', {
  args: [
    positional('revisions', parsers.string, {
      numArgs: { min: 0, max: 2 },
      valueName: 'REV',
      valueTerminator: '--',
    }),
    positional('paths', parsers.string, {
      trailingVarArg: true,
      valueName: 'PATH',
      valueHint: 'file',
    }),
  ],
});
```

`diff HEAD -- src/` returns `revisions: ['HEAD']` and `paths: ['src/']`. Generated usage shows
`[--]`, and completion after the delimiter targets `paths`.

#### Joined file paths

Use `joinWith: ' '` on a literal trailing positional when the rest of the command line represents
one value, such as a path with spaces. Joined positionals return a readonly array by default. Set
`output: 'scalar'` to receive the parsed value directly.

```ts
const open = command('open-file', {
  args: [
    positional('path', parsers.path({ kind: 'file', mustExist: true }), {
      trailingVarArg: true,
      literal: true,
      joinWith: ' ',
      output: 'scalar',
      required: true,
    }),
  ],
});
```

`open-file My Documents/a.txt` joins the two tokens and passes `My Documents/a.txt` to the path
parser once. The file must exist, and the parsed `path` field is a `string`. Omit `required: true`
to make the path optional. Without a default, its type is `string | undefined`.

`joinWith` applies to CLI input and takes precedence over `valueDelimiter` for those tokens.
Environment and config values use their usual parsing rules. Quote the path when the exact
whitespace matters.

In scalar mode, environment and config fallbacks can supply at most one value after delimiter
splitting. Structured examples use a single value such as `{ path: 'My Documents/a.txt' }`.

## Parsers

Built-in parsers include `string`, `integer`, `float`, `bigint`, `boolean`, `url`, `date`,
`duration`, `byteSize`, `keyValue`, `cron`, and `color`. Factory parsers include:

```ts
parsers.literal('auto');
parsers.enum(['dev', 'prod']);
parsers.regex(/^[a-z][a-z0-9-]*$/);
parsers.range(1, 10);
parsers.range(1, 65_535, { integer: true });
parsers.path({ kind: 'file', mustExist: true });
parsers.json(isMyConfig);
parsers.custom('PORT', parsePort);
```

### Exact literals

`parsers.literal(value)` accepts exactly `String(value)` and returns the declared value with its
literal TypeScript type. It supports strings, finite numbers, bigints, booleans and `null`. Matching
preserves whitespace and case. For example, `literal(2)` rejects `02` and `2.0`.

```ts
const mode = parsers.literal('auto'); // ValueParser<'auto'>
mode.parse('auto'); // 'auto'
parsers.literal(false).parse('false'); // false
parsers.literal(42n).parse('42'); // 42n
```

The spelling is available to help and shell completions. Empty strings and strings containing
control characters can be parsed but are omitted from completion suggestions. For multiple string
choices, aliases or case-insensitive matching, use [enums](#paths-and-enums).

### Unions and tuples

Use `parsers.union(...alternatives)` when one token can have several forms. Supply at least two
parsers. The first one that returns a defined value wins, so put broad fallbacks such as
`parsers.string` last. A thrown error or an `undefined` result advances to the next parser. If every
alternative fails, the error lists the parser labels and omits individual error messages.

```ts
const workers = parsers.union(parsers.literal('auto'), parsers.range(1, 128, { integer: true }));
// ValueParser<'auto' | number>
workers.parse('auto'); // 'auto'
workers.parse('4'); // 4
```

Use `parsers.tuple(fields, options?)` when a single token has a fixed number of fields with
different parsers. The field array must be non-empty. The literal separator defaults to a comma. The
parser checks the exact field count before converting any fields, preserves whitespace and lets each
parser decide whether an empty field is valid. The result is a frozen readonly tuple.

```ts
const queue = parsers.tuple([parsers.string, workers], { separator: ':' });
// ValueParser<readonly [string, 'auto' | number]>
queue.parse('web:4'); // ['web', 4]

const jobs = command('jobs', {
  args: [option('queue', queue, { repeatable: true, uniqueBy: ([name,]) => name })],
});
const result = jobs.parse(['--queue', 'web:4', '--queue', 'cron:auto']);
// result.value.queue after narrowing to type 'value' is [['web', 4], ['cron', 'auto']].
```

Each occurrence consumes one token. Use `numArgs` to consume multiple tokens. Tuple errors use
one-based positions in `valuePath`, including the first missing or extra field. For example, `web:0`
fails at position 2 and `web:4:extra` fails at position 3.

### Lists and pairs

Use `list` for a non-empty sequence inside one token. A following positional argument stays
separate. `maxItems` is a positive safe integer checked per list before parsing the first excess
item. `numArgs` controls the option's arity independently. Repeatable options collect one result per
occurrence with the default arity.

```ts
const ids = parsers.list(parsers.integer, { maxItems: 4 });
const steps = parsers.list(parsers.enum(['trim', 'upper']));
const transform = parsers.pair(ids, steps);
transform.parse('1,2=trim,upper'); // { key: [1, 2], value: ['trim', 'upper'] }
const labels = parsers.list(parsers.pair(parsers.string, parsers.string));
labels.parse('a=1,b=x=y,c='); // [{ key: 'a', value: '1' }, { key: 'b', value: 'x=y' }, { key: 'c', value: '' }]
```

Lists infer `readonly [T, ...T[]]` and reject empty items. Pairs infer `{ readonly key: K; readonly
value: V }`. They require a non-empty key and split at the first separator, leaving the value parser
to decide whether empty text is valid. `keyValue` remains available for two strings. Spaces are
preserved. Use a distinct non-empty literal `separator` at each nested level, e.g.
`parsers.list(transform, { separator: ';' })`. Shell quotes do not escape internal separators.
Dynamic completion can suggest values for the active component of a list or pair.

With `repeatable: true`, `--ids 2,0 --ids 1` yields `[[2, 0], [1]]`. `unique: true` compares arrays
and pairs by reference. Use `uniqueBy: (ids) => ids.join(',')` to compare whole integer lists by
content, or refine the list parser to reject duplicate items within each list.

Try [the executable example](examples/structured-values.ts):

```sh
bun examples/structured-values.ts --select-columns 2,0 data.csv --transform 1,2=trim,upper
bun examples/structured-values.ts data.csv --transform 0=trim --transform 1,2=upper,typo
```

The second command exits with status 2. The error identifies occurrence 2, the value side and
item 2. In `CliError` and JSON diagnostics, `occurrence` and numeric entries in `valuePath` are
one-based. Here `valuePath` is `['value', 2]` and `tokenIndex` is 4, the zero-based index in argv.

### Records

Use `parsers.record(key, value, options?)` for a non-empty set of `KEY=VALUE` entries in one
argument. The key parser must return a non-empty string. The value parser can return any supported
type. Each key is optional, so an enum can restrict the allowed keys without requiring all of them.

```ts
const limits = parsers.record(
  parsers.enum(['web', 'api']),
  parsers.union(parsers.literal('auto'), parsers.integer),
);
// ValueParser<{ readonly web?: 'auto' | number; readonly api?: 'auto' | number }>
limits.parse('web=4,api=auto'); // { web: 4, api: 'auto' }
limits.parse('api=2').web; // undefined

const jobs = command('jobs', { args: [option('limits', limits)] });
jobs.parse(['--limits=web=4,api=auto']);
```

The parser rejects duplicate keys after conversion, including aliases for the same enum value. For
`web=1,web=2`, the error's `valuePath` is `[2, 'key']`. The returned record is frozen and has a null
prototype, so keys such as `__proto__` behave like ordinary entries. With `repeatable: true`, each
occurrence produces a separate record.

`RecordParserOptions` accepts `separator` between entries (default `,`), `keyValueSeparator` between
key and value (default `=`), and a positive safe integer `maxItems` per record. Entries split at the
first key-value separator. Use distinct, non-empty separators that leave nested values intact.

```ts
const ports = parsers.record(parsers.string, parsers.list(parsers.integer), {
  separator: ';',
  keyValueSeparator: ':',
  maxItems: 2,
});
ports.parse('web:80,443;api:8080'); // { web: [80, 443], api: [8080] }
```

### Objects

Use `parsers.object(shape, options?)` when each named field has its own parser. A single token
contains the fields in any order. For a variable set of keys sharing one value parser, use
[`parsers.record()`](#records).

```ts
const server = parsers.object({
  host: { parser: parsers.string, aliases: ['h', 'address'], describe: 'Server address' },
  port: { parser: parsers.range(1, 65535, { integer: true }), default: 8080 },
  secure: { parser: parsers.boolean, aliases: ['tls'], describe: 'Use TLS', default: false },
  name: { parser: parsers.string, required: false },
});

server.parse('host=api'); // { host: 'api', port: 8080, secure: false }
server.parse('tls=yes,port=443,h=web'); // { host: 'web', port: 443, secure: true }

const deploy = command('deploy', {
  args: [option('server', server, { repeatable: true, uniqueBy: (item) => item.host })],
});
type Server = Infer<typeof deploy>['server'][number];
// { readonly host: string; readonly port: number; readonly secure: boolean; readonly name?: string }
```

```sh
deploy --server host=api --server host=web,port=443,secure=true
```

Each occurrence produces a frozen object with a null prototype. A plain parser or a descriptor with
only `parser` makes the field required. An `ObjectField<T>` descriptor can also specify `required:
false` to omit an absent property or `default` to supply a value. TypeScript checks the default
against the parser's output type. The parser uses that value directly without converting it again. A
default cannot be `undefined` or combined with `required: true`.

Use `aliases` for alternative input names and `describe` for a short description in
[dynamic completions](#completing-compound-values). An alias satisfies the same required field as
its declared name. Parsed objects, inferred types and diagnostic paths use the declared name. For
example, `host=api,h=web` fails with a duplicate field at `['host']`. Aliases also work in
environment and configuration values.

An empty token supplies no fields, so it succeeds when every field is optional or defaulted. An
explicit `name=` passes an empty string to that field's parser. Spaces and additional equals signs
in a value are preserved. Unknown fields, duplicate names and empty entries are errors.

`ObjectParserOptions` supports `separator` (default `,`), `keyValueSeparator` (default `=`) and
`ignoreCase` (default `false`). Case-insensitive matching applies to field names and aliases. Each
value parser controls its own case matching. Declare at least one field. All names and aliases must
be non-empty, unique under the matching policy and free of control characters and both separators.

Choose distinct, non-empty separators for nested values. The outer parser splits its fields first.

```ts
const deployment = parsers.object({
  name: parsers.string,
  server: parsers.object(
    { host: parsers.string, port: parsers.integer },
    { separator: ';', keyValueSeparator: ':', ignoreCase: true },
  ),
});
deployment.parse('name=api,server=host:localhost;PORT:8080');
// { name: 'api', server: { host: 'localhost', port: 8080 } }
```

For `name=api,server=host:localhost;PORT:bad`, the CLI error and JSON diagnostic report `valuePath:
['server', 'port']`. Missing or duplicate fields also use their declared names. Malformed entries
and unknown names use their one-based position. Sensitive arguments suppress the nested path and
value details.

### Paths and enums

`parsers.path({ kind, mustExist })` returns the supplied path as a string and provides a matching
`file` or `directory` shell completion hint. An existing path must match `kind`, with symlinks
checked against their targets. `mustExist` defaults to `false`, so missing paths are accepted for
output destinations. Set `mustExist: true` on the parser to check that a supplied path exists. Set
`required: true` on the option or positional when the command needs a path from the CLI,
environment, or config. For example, an optional `--config` can require an existing file whenever it
is supplied. [Joined scalar path example](#joined-file-paths)

Enum entries may include aliases, descriptions, and visibility settings:

```ts
const mode = parsers.enum(
  [
    { value: 'development', aliases: ['dev'], describe: 'Local development' },
    { value: 'production', aliases: ['prod'], describe: 'Production deployment' },
    { value: 'legacy', hide: true },
  ],
  { ignoreCase: true },
);

mode.parse('PROD'); // 'production'
```

Aliases and case variants return the canonical value, preserving the inferred literal union. Hidden
entries remain accepted but are omitted from help, error suggestions, and completion. Duplicate or
ambiguous spellings are rejected. `EnumValue` and `EnumParserOptions` describe these settings;
`ValueParser.choices` and `ValueParser.ignoreCase` expose their immutable metadata.

Use `normalizeUnknown` to handle additional spellings. Declared values and aliases take precedence.
After a miss the parser looks up the callback's result once, applying the same case policy. The
canonical union and visible suggestions stay intact. The generated configuration schema allows
strings outside the suggestions because the callback can accept other spellings.

Compose parsers when conversion or an additional validation rule should be reused. `map` transforms
the typed value and keeps the source parser's label, static raw completions, and completion hint
unless completion options are provided. `refine` keeps values that satisfy its predicate; a
type-guard predicate narrows the parser output type. Static completions rejected by the source
parser or predicate are removed when the refined parser is created:

```ts
const seconds = parsers.map(parsers.duration, (milliseconds) => milliseconds / 1_000);
const httpsUrl = parsers.refine(
  parsers.url,
  (value) => value.protocol === 'https:',
  'URL must use HTTPS',
);
const mode = parsers.refine(
  parsers.enum(['dev', 'prod', 'test']),
  (value): value is 'dev' | 'prod' => value !== 'test',
);
```

Pass `ValueParserOptions` as the final argument to either function to replace static completions or
completion hints. Refinement predicates run again when input is parsed, so predicates should be
deterministic when completion output needs to stay aligned with accepted values.

A regex parser returns the original string when the pattern matches. Add `^` and `$` when the
complete argument must match.

A range includes both bounds and accepts fractional values by default. Set `integer: true` to use
the same base-10 safe integer rules as `parsers.integer`: signed integer text is accepted, while
decimals, exponent notation, hex, and values outside JavaScript's safe integer range are rejected.
The parser still returns a `number`. Setting `integer: false` preserves the default behavior.

Durations default to milliseconds (`500` is equivalent to `500ms`) and also accept `s`, `m`, `h`,
and `d`. Byte sizes default to bytes (`512` is equivalent to `512B`) and also accept decimal `KB`
through `TB` and binary `KiB` through `TiB`. Both parsers require non-negative values that resolve
to whole base units and fit within `Number.MAX_SAFE_INTEGER`. Units are case-sensitive and spaces
are invalid. The key/value parser splits at the first `=`.

```ts
parsers.duration.parse('500'); // 500 milliseconds
parsers.duration.parse('1.5s'); // 1500 milliseconds
parsers.byteSize.parse('512'); // 512 bytes
parsers.byteSize.parse('4MiB'); // 4194304 bytes
parsers.keyValue.parse('MODE=safe'); // { key: 'MODE', value: 'safe' }
parsers.cron.parse('30 9 * * MON-FRI'); // original string
parsers.color.parse('oklch(65% 0.2 30)'); // original string
```

The cron parser accepts Bun's five-field syntax and predefined nicknames. It rejects expressions
with no possible execution time.

The color parser accepts CSS colors supported by `Bun.color`, including named, hex, RGB, HSL, LAB,
and OKLCH colors. It returns the original text so handlers can select a Bun output format.

A custom parser can throw an `Error`. The library converts it to a structured `CliError` with
`ErrorKind.InvalidValue`.

## Relations and groups

### Requirements

Use the names from the `args` tuple when declaring relations. `requires` requires the target when
the source is supplied. `requiresIf` compares the source's parsed value. `requiresValue` checks
source presence and compares the supplied target's parsed value. A comparison against a parsed array
matches any element.

```ts
import {
  command,
  flag,
  option,
  parsers,
} from '@konstit/cli';

const release = command('release', {
  args: [
    flag('dry-run'),
    option('format', parsers.enum(['text', 'json'])),
    option('schema'),
    option('token'),
  ],
  requires: [['token', 'dry-run']],
  requiresIf: [['format', 'json', 'schema']],
  requiresValue: [['schema', 'format', 'json']],
});

console.log(release.tryParse(['--format=json', '--schema=schema.json'])); // Success
console.log(release.tryParse(['--format=json'])); // MissingDependency for --schema
console.log(release.tryParse(['--schema=schema.json', '--format=text'])); // MissingDependency for --format
console.log(release.tryParse(['--token=example'])); // MissingDependency for --dry-run
```

CLI, environment, and configuration inputs count as supplied. For each conditional requirement, the
target must be supplied. Use `requirementConditionInput: 'supplied'` to check supplied sources
across `requiresIf`, `requiredIfAny`, and `requiredIfAll`. Use `'resolved'` to consider defaults as
well. When this setting is omitted, `requiresIf` checks resolved values and `requiredIfAny` and
`requiredIfAll` check supplied sources.

```ts
import {
  command,
  flag,
  option,
} from '@konstit/cli';

const sync = command('sync', {
  args: [
    flag('remote'),
    flag('batch'),
    flag('interactive'),
    option('log'),
    option('token'),
    option('profile'),
    option('region'),
  ],
  requirementConditionInput: 'supplied',
  requiredIfAny: [
    {
      conditions: [
        ['remote', true],
        ['batch', true],
      ],
      target: 'log',
    },
  ],
  requiredIfAll: [
    {
      conditions: [
        ['remote', true],
        ['batch', true],
      ],
      target: 'token',
    },
  ],
  requiredUnlessPresent: [{ alternatives: ['interactive'], target: 'profile' }],
  requiredUnlessAll: [
    {
      alternatives: ['interactive', 'profile'],
      target: 'region',
    },
  ],
});

console.log(sync.tryParse(['--interactive', '--profile=dev'])); // Success
console.log(sync.tryParse(['--interactive', '--profile=dev', '--batch'])); // MissingDependency for --log
console.log(
  sync.tryParse(['--interactive', '--profile=dev', '--batch', '--remote', '--log=sync.log']),
); // MissingDependency for --token
console.log(sync.tryParse(['--interactive'])); // MissingRequiredArgument for --region
```

A `requiresIf` tuple can include a fourth element with a count constraint for a repeatable target
option. The count covers all parsed values across occurrences.

```ts
import {
  command,
  option,
  parsers,
} from '@konstit/cli';

const exportCommand = command('export', {
  args: [
    option('mode', parsers.enum(['pair', 'batch', 'any'])),
    option('input', parsers.string, { repeatable: true }),
  ],
  requiresIf: [
    ['mode', 'pair', 'input', { exactValues: 2 }],
    ['mode', 'batch', 'input', { minValues: 2, maxValues: 5 }],
  ],
});

console.log(exportCommand.tryParse(['--mode=pair', '--input=one', '--input=two'])); // Success
console.log(exportCommand.tryParse(['--mode=pair', '--input=one'])); // TooFewValues
```

Use `minValues` or `maxValues` alone for a one-sided constraint. Bounds are inclusive, and all
counts must be non-negative safe integers. Use `exactValues` on its own. A matching rule always
requires the target to be supplied. An absent target produces `MissingDependency`. A supplied target
outside the constraint produces `TooFewValues` or `TooManyValues`.

### Conflicts and exclusivity

Each `conflicts` entry allows at most one listed argument to be supplied. Each `exclusive` argument
conflicts with every other supplied argument declared on the same command. A subcommand and
arguments declared on another command, including inherited globals, fall outside that scope. An
exclusive argument still needs to satisfy the command's requirements.

Enable `strictRelations` to catch direct contradictions when creating a command. For example, a
dependency and a conflict between the same two arguments make the dependency's source unusable.

```ts
import {
  command,
  flag,
  option,
} from '@konstit/cli';

const read = command('read', {
  args: [option('file'), option('url'), flag('stdin')],
  conflicts: [['file', 'url']],
  exclusive: ['stdin'],
  strictRelations: true,
});

console.log(read.tryParse(['--stdin'])); // Success
console.log(read.tryParse(['--file=data.txt'])); // Success
console.log(read.tryParse(['--stdin', '--file=data.txt'])); // ArgumentConflict
console.log(read.tryParse(['--file=data.txt', '--url=https://example.com'])); // ArgumentConflict
```

Adding `requires: [['file', 'url']]` to this definition would throw a `TypeError` during
construction because `--file` and `--url` conflict.

### Overrides

An override fires when its source is supplied on the CLI. All rules use the same original CLI input,
so `a -> b` and `b -> c` clear both targets when both sources are supplied, in either declaration
order. An overridden target returns to its ordinary default or absent value, regardless of token
order. Conditional defaults run on the resulting values, and overridden targets keep their reset
values.

```ts
import {
  command,
  flag,
  option,
  parsers,
} from '@konstit/cli';

const build = command('build', {
  args: [
    flag('reset'),
    option('profile', parsers.enum(['dev', 'prod']), { default: 'dev' }),
    option('mode'),
  ],
  overrides: [['reset', 'profile']],
  defaultIf: [
    {
      source: 'profile',
      equals: 'prod',
      target: 'mode',
      value: 'live',
    },
  ],
});

console.log(build.tryParse(['--profile=prod'])); // profile is prod and mode is live
console.log(build.tryParse(['--profile=prod', '--reset'])); // profile is dev and mode is undefined
console.log(build.tryParse(['--profile=unknown', '--reset'])); // InvalidValue
```

### Argument groups

A group accepts at most one member by default. Set `required: true` to require one, or set
`multiple: true` to allow several. Group `requires` and `conflicts` apply whenever any member is
supplied. Use `requiresGroup` when supplying an argument should require at least one member of a
named group.

```ts
import {
  command,
  flag,
  option,
} from '@konstit/cli';

const publish = command('publish', {
  args: [flag('upload'), option('file'), option('url'), option('format'), flag('preview')],
  requiresGroup: [['upload', 'destination']],
  groups: [
    {
      name: 'destination',
      members: ['file', 'url'],
      requires: ['format'],
      conflicts: ['preview'],
    },
  ],
});

console.log(publish.tryParse(['--upload', '--file=report.txt', '--format=text'])); // Success
console.log(publish.tryParse(['--upload'])); // MissingDependency for the destination group
console.log(publish.tryParse(['--file=report.txt', '--format=text', '--preview'])); // ArgumentConflict
console.log(publish.tryParse(['--help'])); // Shows the group alternatives
```

### Cross-argument validation

Use `validate(args)` for checks involving multiple parsed values. It receives the same typed
arguments as the handler. Return an issue with `argumentName` and `message` to report an
`InvalidValue` error. Use `relatedArguments` to identify other declared arguments involved in the
error.

```ts
const range = command('range', {
  args: [
    option('start', parsers.integer, { default: 0 }),
    option('end', parsers.integer, { required: true }),
  ],
  validate({ start, end }) {
    if (end < start) {
      return {
        argumentName: 'end',
        relatedArguments: ['start'],
        message: 'End must be greater than or equal to start.',
      };
    }
  },
});
```

After the selected command path resolves defaults, overrides, and built-in relations, validators run
from leaf to root. A validator succeeds by returning `undefined`. `runParsed()` uses the original
parse result. Issues that identify a sensitive argument use a generic message in diagnostics.

## Global arguments and custom help

```ts
const verbose = count('verbose', { global: true, short: 'v' });
const profile = option('profile', parsers.string, { global: true });

const serveCommand = command('serve', {
  args: [option('port', parsers.integer, { required: true })],
  handler: ({ port }, context) => {
    const verbosity = context.global(verbose);
    const selectedProfile = context.global(profile);
    // port: number; verbosity: number
    // selectedProfile: string | undefined
  },
});

const cli = command('tool', {
  about: 'Manage services',
  author: 'Example team',
  beforeHelp: 'Run this command from a project directory.',
  afterHelp: 'See https://example.test/docs for more help.',
  args: [verbose, profile],
  subcommands: [serveCommand],
  subcommandRequired: true,
});
```

A global named argument is available before or after nested subcommands. It is shown in nested help
and completion. A handler receives local fields in its first parameter.
`context.global(globalArgument)` returns a registered global value with its exact inferred type.

Use `overrideUsage`, `overrideHelp`, `disableHelpFlag`, `disableVersionFlag`, and
`disableHelpSubcommand` for custom control output.

Set `hideStandardFlagsInSubcommandHelp: true` on a parent command to omit the generated help and
version flags and any `colorFlag()` switches from its descendants' help text. The flags remain
available on the command line.

## Shell completions

Generate scripts for Bash, Zsh, Fish, and PowerShell with a completion subcommand:

```ts
import {
  command,
  completionShells,
  parsers,
  positional,
} from '@konstit/cli';

const completion = command('completion', {
  about: 'Generate a shell completion script',
  args: [positional('shell', parsers.enum(completionShells), { required: true })],
  handler: async ({ shell }) => {
    const { generateCompletion } = await import('@konstit/cli/completion');
    process.stdout.write(
      generateCompletion(cli, shell, {
        executable: 'tiny-git',
        dynamic: true,
      }),
    );
  },
});

const cli = command('tiny-git', {
  subcommands: [completion],
  subcommandRequired: true,
});

process.exitCode = await cli.run();
```

The generated scripts include visible options, aliases, built-ins, nested subcommands, and static
parser values. When a command is registered under several parents, completions inherit globals from
the selected path. Hidden arguments and commands are omitted from suggestions. Plain `cli.run()`
detects and serves dynamic completion requests.

Enable repair-aware completion with `cli.run({ repair: 'suggest' })` or any other repair mode. For
direct calls, pass `{ repair: true }` to `resolveDynamicCompletion()`. With `--mapped` already
supplied, the next word can prioritize `--format=json`. Completing `--format=` narrows the choices
to the required value. If no candidate matches a prefix, the resolver can suggest a corrected
option, subcommand, value or active component, with closer spellings first. For example, a list of
modes can complete `--modes=safe,fst` to `--modes=safe,fast` without changing the first item.

Repair-aware completion filters conflicting options, group members, exclusive arguments,
non-repeatable options already supplied and subcommands blocked by local arguments. Shell
descriptions include requirement and conflict hints alongside existing help. The resolver's optional
`conflicts` array explains excluded spellings, for example `{ value: '--yaml', reason: 'Conflicts
with --json' }`. Hidden or sensitive blockers are described generically. No input values are
included in conflict reasons.

The resolver uses the scanned arguments before the cursor, including environment and configuration
fallbacks. It suggests one word at a time, leaves custom providers in control of their values and
never inserts template placeholders. Tab completion does not run the repair search, command
validators, interactive prompts or handlers.

Use parser metadata for static values and path completion:

```ts
const region = parsers.custom('REGION', parseRegion, {
  completions: ['us-east-1', 'eu-west-1'],
});

const config = option('config', parsers.string, { valueHint: 'file' });
const output = positional('output', parsers.string, { valueHint: 'directory' });
```

### Completing compound values

Generate a script with `{ dynamic: true }` for component-aware suggestions. For example, the
[structured values example](examples/structured-values.ts) accepts a pair of lists.

```ts
const transform = parsers.pair(
  parsers.list(parsers.integer),
  parsers.list(parsers.enum(['trim', 'upper'])),
);
const plan = command('plan', { args: [option('transform', transform)] });
const { resolveDynamicCompletion } = await import('@konstit/cli/completion');
const result = await resolveDynamicCompletion(plan, ['--transform=1,2=trim,u']);
// result.current is 'u' and the candidate is '--transform=1,2=trim,upper'.
```

Completion follows literal separators through nested lists, pairs and tuples. It completes a pair's
key until the first separator and its value afterwards. Lists complete the last item up to
`maxItems`. Suggestions preserve the existing prefix, use the active parser's case matching and
descriptions, and omit hidden enum choices. The resolver uses parser metadata without running
transformations or predicates on the unfinished token. Parsing the finished value still applies
those checks.

Tuples suggest values for the current field. Unions combine suggestions in declaration order and
remove duplicates. For the queue example above, typing `--queue=web:a` suggests `--queue=web:auto`.
The union also exposes visible whole-token suggestions to static scripts.

Records suggest unused keys and complete the current value after the key-value separator. For the
[limits example](#records), `--limits=web=4,` suggests `--limits=web=4,api` and
`--limits=web=4,api=a` suggests `--limits=web=4,api=auto`. Key suggestions account for declared enum
aliases and case matching. Custom key transformations run only during parsing.

Objects suggest each unused field once, using its declared name and the key-value separator. Shells
that support descriptions display the field's `describe` text. In the [server example](#objects),
`--server=h=api,s` suggests `--server=h=api,secure=` with the description “Use TLS”. Completing
`--server=h=api,tls=t` preserves both aliases and suggests `--server=h=api,tls=true`. After the
key-value separator, the active value parser supplies its own descriptions, visibility and file or
directory hints.

`map` and `refine` preserve component completion unless you supply explicit whole-value
`completions`. An argument's `complete` callback takes precedence and receives the full value after
any option prefix and argument-level delimiter. Standalone scripts also preserve option prefixes and
split at the argument's `valueDelimiter`. For example, with a comma delimiter and the choices `fast`
and `safe`, `--mode=fast,s` completes to `--mode=fast,safe`. Each item uses the parser's whole-value
suggestions. Completing fields inside a compound parser requires dynamic completion.

### Dynamic providers

Use the `complete` argument field when candidates depend on the command line:

```ts
const packageOption = option('package', parsers.string, {
  complete: async ({ current, commandPath, rawValues }) => {
    const workspace = rawValues.workspace?.at(-1);
    const packages = await findWorkspacePackages(workspace, current);
    return packages.map((name) => ({
      value: name,
      description: `Package in ${commandPath.join(' ')}`,
    }));
  },
});
```

Providers can return an array, a promise, or an async iterable. Scripts can also be generated
directly with `generateCompletion(cli, shell, options)`.

Dynamic providers can read preceding parsed arguments and their fallbacks in `context.values`. Pass
`config` and `env` to `resolveDynamicCompletion()` to use the same inputs as a command invocation.
The shell completion request served by `run()` uses that invocation's `config` and `env`.

## Command metadata and documentation

Set `helpHeading` on a subcommand to place it under a custom heading in the parent's help, Markdown,
and man pages. For example, give `clone` and `fetch` the heading `Repository` to list them together.
Subcommands without a heading appear under `Commands`.

Set `examples` on a command or subcommand to include an Examples section in `--help`, Markdown, and
man pages. Examples appear in declaration order. Terminal help adds a `$` prompt before each
command. Omit `description` for a compact list of invocations.

Use an `args` object keyed by the command's declared argument names. Required arguments must be
present. Use arrays for arguments that collect multiple values, booleans for flags, and integers for
counters. The renderer adds the command path, option spellings, and shell quoting. Use `args: {}`
for a command that accepts an argument-free invocation, or `command` for a full shell snippet. Use
canonical enum values and a raw token string for parsers that return objects. Application parsers
and validators run when executing the CLI.

```ts
const cli = command('tiny-git', {
  subcommands: [
    command('clone', {
      args: [
        positional('repository', parsers.string, { required: true }),
        positional('directory', parsers.string, { required: true }),
        flag('bare'),
      ],
      examples: [
        {
          args: {
            repository: 'https://github.com/oven-sh/bun',
            directory: '.',
            bare: true,
          },
          description: 'Clone into the current directory.',
        },
      ],
    }),
  ],
});
```

Export an immutable, callback-free command tree with `describeCommand()`:

```ts
import {
  describeCommand,
  renderManPage,
  renderMarkdown,
} from '@konstit/cli';

const metadata = describeCommand(cli);
const markdown = renderMarkdown(cli, { title: 'Tiny Git reference' });
const man = renderManPage(cli, {
  title: 'tiny-git',
  section: '1',
  source: 'Tiny Git',
  manual: 'Tiny Git manual',
});

await Bun.write('tiny-git.md', markdown);
await Bun.write('tiny-git.1', man);
```

Handlers, parser `parse` functions, and dynamic completion callbacks are omitted. Metadata arrays
and nested records are frozen. Hidden arguments, aliases, and subcommands are omitted by default;
pass `{ includeHidden: true }` to `describeCommand()`, `renderMarkdown()`, or `renderManPage()` to
include them.

Nested command metadata keeps local arguments in `arguments` and ancestor globals in
`inheritedArguments`. The root command has an empty `inheritedArguments` array. Documentation
renderers include each inherited global once in the nested command's options.

Defaults are exposed only when they can be represented by `MetadataValue`. Strings, booleans,
`null`, finite numbers, plain objects, and arrays are copied recursively; `bigint`, `Date`, `URL`,
and `RegExp` values use stable string forms. Functions, symbols, `undefined`, non-finite numbers,
class instances, accessor properties, sparse arrays, cycles, and other unsupported values omit
`defaultValue`. Composite values are copied all-or-nothing so an unsupported element cannot shift
array positions or partially rewrite a default. `hasDefaultValue` still reports that the argument
was configured with a default. The same safe-value rules apply to relation expectations and
`defaultMissingValue`.

Metadata also includes `defaultIf`, `argsOverrideSelf`, collection defaults, and enum `choices` with
aliases and descriptions. Hidden enum choices follow the same `includeHidden` setting as hidden
arguments.

### Compound parser metadata

Use `argument.parser?.kind` to identify the structure of a token. Each child is another frozen
`ParserMetadata` object. Leaf parsers omit `kind`. Their `label` is a display placeholder and can be
shared by different parsers.

| `kind`                             | Children                                              | Settings                                              |
| ---------------------------------- | ----------------------------------------------------- | ----------------------------------------------------- |
| [`list`](#lists-and-pairs)         | `item` parses each element                            | `separator`, optional `maxItems`                      |
| [`pair`](#lists-and-pairs)         | `key` and `value` parse the two sides                 | `separator`                                           |
| [`tuple`](#unions-and-tuples)      | `items` lists the parsers in position order           | `separator`                                           |
| [`union`](#unions-and-tuples)      | `alternatives` lists every parser in the order tried  |                                                       |
| [`record`](#records)               | `key` and `value` apply to each entry                 | `separator`, `keyValueSeparator`, optional `maxItems` |
| [`object`](#object-field-metadata) | `fields` holds named descriptors with a `parser` each | `separator`, `keyValueSeparator`, `ignoreCase`        |

For example, `web=jobs:auto,api=reports:4` is a record whose values are tuples. To inspect the
accepted forms of the worker count, follow the second tuple position to its union.

```ts
const workers = parsers.union(parsers.literal('auto'), parsers.integer);
const queue = parsers.tuple([parsers.string, workers], { separator: ':' });
const queues = parsers.record(parsers.string, queue, { maxItems: 4 });
const app = command('deploy', { args: [option('queues', queues)] });
const parser = describeCommand(app).arguments[0]?.parser;

parser?.kind; // 'record'
parser?.value?.separator; // ':'
parser?.value?.items?.[1]?.alternatives?.map((child) => child.label); // ['auto', 'integer']
```

Separators include their defaults. `maxItems` limits entries within one token and is absent for
unbounded lists and records. `map` and `refine` preserve the input structure even when they replace
whole-token completions. Child choices and completion hints apply to the corresponding part of the
token. Hidden choices respect `includeHidden` at every level. Sensitive arguments omit the entire
`parser` entry even with `includeHidden: true`.

### Object field metadata

For [object parsers](#objects), `describeCommand()` exposes a frozen `parser.fields` array in
declaration order. Each `ObjectFieldMetadata` entry describes one canonical field. Its `aliases`
array contains alternative spellings, and `describe` holds the optional completion description.

```ts
const server = parsers.object({
  host: { parser: parsers.string, aliases: ['h'], describe: 'Server address' },
  port: { parser: parsers.integer, default: 8080 },
  name: { parser: parsers.string, required: false },
});
const app = command('deploy', { args: [option('server', server)] });
const fields = describeCommand(app).arguments[0]?.parser?.fields;

fields?.filter((field) => field.required).map((field) => field.name); // ['host']
fields?.find((field) => field.name === 'port')?.defaultValue; // 8080
```

`required` applies when the object token is supplied. Both optional and defaulted fields have
`required: false`. A defaulted field has `hasDefaultValue: true` even when the default cannot be
copied into `defaultValue`. Field defaults use the same `MetadataValue` rules as argument defaults.

The object parser also reports `separator`, `keyValueSeparator`, and `ignoreCase` for field names.
Each field's `parser` contains its own metadata, including `fields` for a nested object, `choices`
for an enum, or any of the [compound parser structures](#compound-parser-metadata).

## CLI compatibility checks

Use `diffCommands(previous, current)` to find changes that could affect existing scripts. Either
input can be a live command or a `CommandMetadata` snapshot from `describeCommand()`.

```ts
import {
  command,
  diffCommands,
  option,
  parsers,
} from '@konstit/cli';

const previous = command('export', {
  args: [option('format', parsers.enum(['csv', 'json']), { short: 'f' })],
});
const current = command('export', {
  args: [option('format', parsers.enum(['json']), { required: true })],
});

const changes = diffCommands(previous, current);
const breaking = changes.filter(({ severity }) => severity === 'breaking');
breaking.map(({ kind }) => kind); // ['alias-removed', 'choice-removed', 'argument-required']
```

### Change severity

Each finding has a `kind` (`CommandChangeKind`) describing what changed and a `severity`
(`CommandChangeSeverity`) describing its effect on existing CLI invocations.

- **`breaking`** means a previously valid invocation may fail. This includes removals, loss of
  global scope, newly required arguments or fields, stricter arity, new conflicts and new
  dependencies.
- **`behavioral`** means the same input can produce a different result. This covers changes to
  defaults, including conditional, missing-value and field defaults. It also covers enabling
  `defaultToHelp`, which redirects an empty invocation to help.
- **`compatible`** means an argument accepts more input while retaining its previous counts and
  occurrences. This includes lowering the minimum, raising or removing the maximum, and allowing
  repeated occurrences.

For `arity-changed`, any new restriction takes precedence. For example, changing from one to three
values to a minimum of two is breaking because one value is no longer valid. The classification
concerns declared CLI inputs. Widening an argument can still affect how it consumes adjacent tokens
or the type a handler receives.

Severity applies to each finding independently. Adding an optional argument or a subcommand alone
still produces no finding.

### Comparing releases in CI

Save the public interface of the released command with `await Bun.write('cli.json',
JSON.stringify(describeCommand(cli), null, 2))`. Keep that snapshot under version control. Compare
it with the current command before updating the baseline. This example prints every finding and
fails CI only for breaking changes.

```ts
import {
  diffCommands,
  type CommandMetadata,
} from '@konstit/cli';

import { cli } from './cli';

const previous: CommandMetadata = await Bun.file('cli.json').json();
const changes = diffCommands(previous, cli);
for (const change of changes) {
  const path = [...change.commandPath, change.argumentName, ...(change.parserPath ?? [])];
  console.error(
    change.severity,
    path.filter((part) => part !== undefined).join(' '),
    change.kind,
    change.message,
  );
}
if (changes.some(({ severity }) => severity === 'breaking')) {
  process.exitCode = 1;
}
```

### Finding details

The result is a frozen, JSON-serializable `readonly CommandChange[]`. An empty array means no
tracked change was found.

| Kind                                 | Details                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `command-removed`                    | The previous `commandPath`, once for the removed subtree                                         |
| `argument-removed`, `global-removed` | A declared argument disappeared or lost global scope                                             |
| `alias-removed`                      | A lost command, option, field or enum spelling in `alias`, including option prefixes             |
| `argument-required`                  | A new or stricter `presence`, including `without-subcommand`                                     |
| `arity-changed`                      | `previous` and `current` each contain `min`, `max` and `repeatable`. A null maximum is unbounded |
| `choice-removed`                     | A previously declared enum or literal spelling in `choice`                                       |
| `field-removed`, `field-required`    | An object field disappeared or became required                                                   |
| `default-changed`                    | `defaultKind` is `value` (including collections and fields), `missing` or `conditional`          |
| `conflict-added`                     | A newly forbidden pair in `arguments`, or an empty array for conflicts with subcommands          |
| `requirement-added`                  | The new `rule` and its `arguments`, including conditional, group and command requirements        |

Commands are matched by name, including a previous name retained as an alias. Arguments are matched
by declared name. Globals are compared once where declared. Conflicts are compared as pairs across
groups, `exclusive` and `conflicts`. Conditional defaults keep their priority within each target.
Findings omit default values and comparison values.

Nested findings use `parserPath` with canonical field names and zero-based tuple or union positions.
Union alternatives share accepted choice spellings. Compound branches of the same kind are paired in
declaration order. Only declared metadata is compared. Custom parser behavior, validators, inferred
prefixes and changes between two redacted values cannot be determined from a snapshot.

Live commands use the same visibility rules as `describeCommand()`. To include hidden declarations,
use `{ includeHidden: true }` when saving the baseline and as the third argument to
`diffCommands()`. Saved snapshots keep their original visibility.

## Deprecation warnings

Set `deprecated` to a replacement message on a command or argument. Use `deprecatedAliases` to warn
only for specific aliases already declared in `aliases` or `visibleAliases`:

```ts
import {
  command,
  getWarnings,
  option,
  parsers,
} from '@konstit/cli';

const cli = command('build', {
  args: [
    option('output', parsers.string, {
      aliases: ['out'],
      deprecatedAliases: { out: 'Use --output instead.' },
    }),
  ],
  handler: ({ output }) => console.log(output),
});

const result = cli.tryParse(['--out', 'dist']);
console.log(getWarnings(result));
await cli.runParsed(result);
```

Parsing collects immutable structured warnings without printing them. `run()` and `runParsed()`
write warnings to stderr before execution or a parse failure. Set `onWarning` to receive each
warning yourself; a no-op callback suppresses output. Help, version, and completion output do not
emit warnings. Warnings are collected once per deprecated spelling and command path. Argument
warnings require explicit CLI input; environment values, configuration, and defaults do not warn.
Alias warnings apply to exact alias spellings.

## Development

```sh
bun install
bun run check:all
bun run lint:all
bun run format:check
bun run examples/gitlike.ts --help
```

The Bun configuration requires 100% line and function coverage.
