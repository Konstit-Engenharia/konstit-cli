import type { ArgumentDefinition } from '../../argument/index.js';
import type { CommandDefinition } from '../schema.js';

import { suggestTokenCandidates } from '../../help/diagnostics.js';
import {
  argumentLongNames,
  commandWords,
  hasOptionBinding,
  isNegativeNumberToken,
  literalWords,
  matchSubcommand,
  optionStateAfter,
  parseLongOptionToken,
  recognizeOptionValue,
  recognizeShortOptions,
  recognizeWord,
  splitArgumentValue,
  type ArgvState,
  type OptionValueState,
  type WordState,
} from './recognition.js';

export interface WordScope {
  readonly command: CommandDefinition;
  readonly inheritedGlobals: readonly ArgumentDefinition[];
  readonly args: readonly ArgumentDefinition[];
  readonly positionals: readonly ArgumentDefinition[];
  readonly defaultChild: CommandDefinition | undefined;
}

export function wordScope(
  command: CommandDefinition,
  inheritedGlobals: readonly ArgumentDefinition[],
  defaultChild: CommandDefinition | undefined,
): WordScope {
  return {
    command,
    inheritedGlobals,
    args: inheritedGlobals.length === 0 ? command.arguments : [...command.arguments, ...inheritedGlobals],
    positionals: command.arguments.filter(({ kind }) => kind === 'positional'),
    defaultChild,
  };
}

type WordTransition =
  | { readonly kind: 'json' | 'help' | 'version' | 'subcommand-help' | 'long-option' | 'short-options' | 'unexpected'; }
  | { readonly kind: 'ambiguous'; readonly commands: readonly CommandDefinition[]; }
  | { readonly kind: 'enter-child'; readonly child: CommandDefinition; }
  | { readonly kind: 'enter-default'; readonly child: CommandDefinition; }
  | { readonly kind: 'skip'; readonly next: WordState; readonly advance: boolean; }
  | { readonly kind: 'positional'; readonly argument: ArgumentDefinition; readonly next: WordState; };

function builtin(command: CommandDefinition, word: string): 'json' | 'help' | 'version' | undefined {
  if (command.enableJsonFlag && word === '--json') {
    return 'json';
  }
  if (!command.disableHelpFlag && (word === '--help' || word === '-h')) {
    return 'help';
  }
  if (!command.disableVersionFlag && command.version !== undefined && (word === '--version' || word === '-V')) {
    return 'version';
  }
  return undefined;
}

export function acceptsOptionLookingPositional(
  scope: WordScope,
  argument: ArgumentDefinition | undefined,
  word: string,
): boolean {
  if (
    argument === undefined
    || word === '-'
    || word === '--'
    || !word.startsWith('-')
    || !(argument.allowHyphenValues || (argument.allowNegativeNumbers && isNegativeNumberToken(word)))
    || builtin(scope.command, word) !== undefined
  ) {
    return false;
  }
  // A declared first short option reserves its cluster, even when a later member is unknown.
  if (word.startsWith('--')) {
    const { name } = parseLongOptionToken(word);
    return !scope.args.some((arg) => argumentLongNames(arg).includes(name));
  }
  return recognizeShortOptions(word, scope.args).next().value?.kind === 'unknown';
}

/**
 * An explicit child consumes its name. A default child must read the same word again.
 *
 * @param {WordScope} scope - Current command scope.
 * @param {ArgumentDefinition | undefined} positional - Next positional argument, if any.
 * @param {WordState} mode - Current token recognition state.
 * @param {string} word - Token under consideration.
 * @param {'parse' | 'scan' | 'cursor'} input - Source of the token.
 * @param {(word: string) => CommandDefinition | undefined} [external] - Resolver for external subcommands.
 * @returns {WordTransition} How to consume the token and update the scope.
 */
function transitionWord(
  scope: WordScope,
  positional: ArgumentDefinition | undefined,
  mode: WordState,
  word: string,
  input: 'parse' | 'scan' | 'cursor',
  external?: (word: string) => CommandDefinition | undefined,
): WordTransition {
  const { command, defaultChild } = scope;
  const current = positional?.literal === true ? literalWords : mode;
  if (current.kind === 'command') {
    const flag = builtin(command, word);
    if (flag !== undefined) {
      return { kind: flag };
    }
  }
  const kind = recognizeWord(
    current,
    word,
    current.kind === 'command' && acceptsOptionLookingPositional(scope, positional, word),
  );
  if (kind === 'end-options') {
    if (defaultChild !== undefined && positional === undefined && input !== 'cursor') {
      return { kind: 'enter-default', child: defaultChild };
    }
    return {
      kind: 'skip',
      next: literalWords,
      advance: positional?.valueTerminator === word,
    };
  }
  if (kind === 'long-option' || kind === 'short-options') {
    return defaultChild !== undefined && !hasOptionBinding(scope.args, word, kind)
      ? { kind: 'enter-default', child: defaultChild }
      : { kind };
  }
  if (kind === 'command-word') {
    // Empty completion input may offer the default positional alongside explicit children.
    if (
      word === ''
      && input !== 'parse'
      && positional === undefined
      && defaultChild?.arguments.some((arg) => arg.kind === 'positional')
    ) {
      return { kind: 'enter-default', child: defaultChild };
    }
    const match = matchSubcommand(command, word);
    const help = word === 'help' && command.subcommands.length > 0 && !command.disableHelpSubcommand;
    if (input === 'parse' && help && match.kind !== 'exact') {
      return { kind: 'subcommand-help' };
    }
    if (match.kind === 'exact' || match.kind === 'unique') {
      return { kind: 'enter-child', child: match.command };
    }
    if (match.kind === 'ambiguous' && input === 'parse') {
      return { kind: 'ambiguous', commands: match.commands };
    }
    if (positional === undefined && match.kind === 'none') {
      const child = external?.(word);
      if (child !== undefined) {
        return { kind: 'enter-child', child };
      }
      if (
        !help
        && defaultChild?.arguments.some((arg) => arg.kind === 'positional')
        && !suggestTokenCandidates(word, command, scope.inheritedGlobals).some(
          (candidate) => matchSubcommand(command, candidate).kind === 'exact',
        )
      ) {
        return { kind: 'enter-default', child: defaultChild };
      }
    }
  }
  if (positional === undefined) {
    return { kind: 'unexpected' };
  }
  if (positional.valueTerminator === word) {
    return { kind: 'skip', next: current, advance: true };
  }
  return { kind: 'positional', argument: positional, next: positional.trailingVarArg ? literalWords : current };
}

type WordEvent =
  & { readonly index: number; readonly token: string; }
  & (
    | Exclude<WordTransition, { kind: 'skip' | 'positional'; }>
    | { readonly kind: 'positional'; readonly argument: ArgumentDefinition; readonly values: readonly string[]; }
  );

/** Owns the absolute argv position and applies transitions before handing values to either consumer. */
export class ArgvCursor {
  readonly #words: readonly string[];
  #index = 0;
  #state: ArgvState = commandWords;
  #positionalIndex = 0;
  #positionalCount = 0;

  constructor(words: readonly string[]) {
    this.#words = words;
  }

  get state(): ArgvState {
    return this.#state;
  }

  remaining(): string[] {
    return this.#words.slice(this.#index);
  }

  positional(scope: WordScope): ArgumentDefinition | undefined {
    return scope.positionals[this.#positionalIndex];
  }

  #enterChild(): void {
    this.#state = commandWords;
    this.#positionalIndex = 0;
    this.#positionalCount = 0;
  }

  #advancePositional(): void {
    this.#positionalIndex += 1;
    this.#positionalCount = 0;
  }

  next(
    scope: WordScope,
    input: 'parse' | 'scan',
    external?: (word: string) => CommandDefinition | undefined,
  ): WordEvent | undefined {
    while (this.#state.kind !== 'option-values') {
      const index = this.#index;
      const token = this.#words[index];
      if (token === undefined) {
        return undefined;
      }
      this.#index += 1;
      const step = transitionWord(scope, this.positional(scope), this.#state, token, input, external);
      switch (step.kind) {
        case 'skip':
          this.#state = step.next;
          if (step.advance) {
            this.#advancePositional();
          }
          continue;
        case 'enter-default':
        case 'enter-child':
          if (step.kind === 'enter-default') {
            this.#index = index;
          }
          this.#enterChild();
          return { ...step, token, index };
        case 'positional': {
          const { argument } = step;
          this.#state = step.next;
          if (argument.joinWith !== undefined) {
            const joined = this.#words.slice(index).join(argument.joinWith);
            this.#index = this.#words.length;
            return { kind: 'positional', argument, values: [joined], token, index };
          }
          const values = splitArgumentValue(argument, token);
          this.#positionalCount += values.length;
          if (!argument.repeatable && argument.maxValues !== null && this.#positionalCount >= argument.maxValues) {
            this.#advancePositional();
          }
          return { kind: 'positional', argument, values, token, index };
        }
        default:
          return { ...step, token, index };
      }
    }
    return undefined;
  }

  /**
   * Only the unfinished word may leave a pending option open at the end of the scanned prefix.
   *
   * @param {ArgumentDefinition} argument - Argument declaration.
   * @param {string | undefined} inline - Value attached to the option.
   * @param {(word: string, index: number) => boolean} isSubcommand - Tests whether a token names a subcommand.
   * @param {(values: readonly string[], index: number, consumed: number) => void} append - Receives split values and
   *   their position.
   * @returns {number} Number of split values consumed.
   */
  readOption(
    argument: ArgumentDefinition,
    inline: string | undefined,
    isSubcommand: (word: string, index: number) => boolean,
    append: (values: readonly string[], index: number, consumed: number) => void,
  ): number {
    let consumed = 0;
    const take = (raw: string, index: number) => {
      const values = splitArgumentValue(argument, raw);
      append(values, index, consumed);
      consumed += values.length;
    };
    if (inline !== undefined) {
      take(inline, this.#index - 1);
    }
    this.#state = optionStateAfter(argument, consumed);
    while (this.#state.kind === 'option-values') {
      const word = this.#words[this.#index];
      if (word === undefined) {
        break;
      }
      const action = recognizeOptionValue(this.#state, word, (token) => isSubcommand(token, this.#index));
      if (action !== 'take-value') {
        if (action === 'take-terminator') {
          this.#index += 1;
        }
        this.#state = commandWords;
        break;
      }
      take(word, this.#index);
      this.#index += 1;
      this.#state = optionStateAfter(argument, consumed);
    }
    return consumed;
  }

  /**
   * Close a pending occurrence at the completion boundary without consuming the fragment.
   *
   * @param {string} word - Token under consideration.
   * @param {(word: string) => boolean} isSubcommand - Tests whether a token names a subcommand.
   * @returns {OptionValueState | undefined} The option state closed by this word, if any.
   */
  finishOption(word: string, isSubcommand: (word: string) => boolean): OptionValueState | undefined {
    const pending = this.#state;
    if (pending.kind !== 'option-values' || recognizeOptionValue(pending, word, isSubcommand) === 'take-value') {
      return undefined;
    }
    this.#state = commandWords;
    return pending;
  }

  implicitChild(scope: WordScope, word: string): CommandDefinition | undefined {
    if (this.#state.kind !== 'command' || scope.defaultChild === undefined) {
      return undefined;
    }
    const step = transitionWord(scope, this.positional(scope), this.#state, word, 'cursor');
    if (step.kind !== 'enter-default') {
      return undefined;
    }
    this.#enterChild();
    return step.child;
  }
}
