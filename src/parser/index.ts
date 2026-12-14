/** Public value parser types and the built-in parser namespace. */
export { parsers } from './builtins.js';
export type { ListParserOptions, PairParserOptions, ValuePathSegment } from './compound.js';
export {
  type CompletionValueHint,
  type EnumParserOptions,
  type EnumValue,
  isAuthoritativeEnumParser,
  type KeyValuePair,
  type PathParserOptions,
  type RangeParserOptions,
  validateValueParser,
  type ValueParser,
  type ValueParserOptions,
} from './core.js';
