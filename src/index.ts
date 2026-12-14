export {
  colorFlag,
  count,
  flag,
  option,
  positional,
  type ArgumentOptions,
  type CountOptions,
  type FlagOptions,
  type NamedArgumentOptions,
  type OptionOptions,
  type PositionalOptions,
  type ValueCountRange,
} from './argument/index.js';
export { command } from './command/index.js';
export type { CommandRepair, RepairEdit, RepairInput, RepairTemplate } from './command/repair.js';
export type { CommandExample, CommandExampleInput } from './command/schema.js';
export type {
  CommandGroupOptions,
  CommandHandler,
  CommandHook,
  CommandOptions,
  CommandValidationIssue,
  CommandValidator,
  ExternalSubcommandResolver,
  HandledCommand,
  HandlerContext,
  HandlerResult,
  HookToken,
  Infer,
  InferConfig,
  InferHandlerArgs,
  JsonValue,
  PromptHandler,
  PromptRequest,
  RequirementConditionInput,
  RunOptions,
  RunParsedOptions,
} from './command/types.js';
export { hookToken } from './command/types.js';
export { completionShells, isCompletionShell, type CompletionShell } from './completion/shell.js';
export { loadConfig, loadConfigs } from './configuration/load.js';
export { generateConfigSchema, type CommandConfigSchema } from './configuration/schema.js';
export type { CommandConfig, ConfigValue, ParseOptions } from './configuration/shape.js';
export {
  validateConfig,
  type ConfigValidationIssue,
  type ConfigValidationIssueKind,
  type ConfigValidationResult,
} from './configuration/validation.js';
export type { CommandChange, CommandChangeKind, CommandChangeSeverity } from './metadata/changes.js';
export { describeCommand } from './metadata/describe.js';
export { diffCommands } from './metadata/diff.js';
export { renderManPage, type ManPageOptions } from './metadata/man-page.js';
export { renderMarkdown, type MarkdownOptions } from './metadata/markdown.js';
export type {
  ArgumentArityMetadata,
  ArgumentMetadata,
  CommandAliasMetadata,
  CommandMetadata,
  CommandMetadataOptions,
  ConditionalDefaultMetadata,
  ConditionalRequirementMetadata,
  ConditionalSetRequirementMetadata,
  GroupMetadata,
  GroupRequirementMetadata,
  MetadataValue,
  ObjectFieldMetadata,
  ParserMetadata,
  RequiredUnlessMetadata,
  RequirementMetadata,
  ValueConditionMetadata,
} from './metadata/types.js';
export {
  parsers,
  type CompletionValueHint,
  type EnumParserOptions,
  type EnumValue,
  type KeyValuePair,
  type ListParserOptions,
  type ObjectField,
  type ObjectParserOptions,
  type PairParserOptions,
  type PathParserOptions,
  type RangeParserOptions,
  type RecordParserOptions,
  type TupleParserOptions,
  type ValueParser,
  type ValueParserOptions,
  type ValuePathSegment,
} from './parser/index.js';
export { getWarnings, type DeprecationWarning } from './result/deprecation.js';
export {
  CliError,
  CommandFailure,
  DisplayKind,
  ErrorKind,
  type CliErrorDetails,
  type ParseDisplay,
  type ParseFailure,
  type ParseOutcome,
  type ParseResult,
  type ParseValue,
} from './result/error.js';
export { getConfigValueFile, getValueSource, type ValueSource } from './result/value-source.js';
export type { ConsoleOptions, ConsoleWriters, HandlerConsole, SyncOutputWriter } from './terminal/console.js';
export { writeBatches, type OutputWriter, type WriteBatchesOptions } from './terminal/output.js';
export type { FileStat, FileStyleOptions, LinkStyleOptions, PathStyleOptions, Style, StyleOptions } from './terminal/style.js';
