import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import {
  dirname,
  resolve,
} from 'node:path';

import type { CommandDefinition } from '../schema.js';

import {
  commandError,
  sanitizeDiagnostic,
} from '../../help/diagnostics.js';
import {
  CliError,
  ErrorKind,
  type CliErrorDetails,
} from '../../result/error.js';

const maxDepth = 32;

interface ArgumentOrigin {
  readonly tokenIndex: number;
  readonly argumentFile?: NonNullable<CliErrorDetails['argumentFile']>;
}

interface ArgumentFileFrame {
  readonly path: string;
  readonly canonicalPath: string;
  readonly directory: string;
  readonly tokenIndex: number;
  readonly lines: ArrayIterator<[number, string]>;
}

type ArgumentFileTransition =
  | { readonly kind: 'emit'; readonly token: string; readonly origin: ArgumentOrigin; }
  | { readonly kind: 'open'; readonly path: string; readonly origin: ArgumentOrigin; }
  | { readonly kind: 'close' | 'done'; };

export function expandArgumentFiles(
  definition: CommandDefinition,
  argv: readonly string[],
): { readonly tokens: string[]; readonly origins: readonly ArgumentOrigin[]; } {
  const tokens: string[] = [];
  const origins: ArgumentOrigin[] = [];
  const cwd = process.cwd();
  const input = argv.entries();
  const files: ArgumentFileFrame[] = [];

  // Each include suspends the enclosing iterator until all its nested files have closed.
  while (true) {
    const step = nextArgumentFileTransition(files.at(-1), input, cwd);
    switch (step.kind) {
      case 'emit':
        tokens.push(step.token);
        origins.push(step.origin);
        break;
      case 'open':
        files.push(openArgumentFile(definition, files, step.path, step.origin));
        break;
      case 'close':
        files.pop();
        break;
      case 'done':
        return { tokens, origins };
    }
  }
}

function nextArgumentFileTransition(
  frame: ArgumentFileFrame | undefined,
  input: ArrayIterator<[number, string]>,
  cwd: string,
): ArgumentFileTransition {
  const next = (frame?.lines ?? input).next();
  if (next.done) {
    return { kind: frame === undefined ? 'done' : 'close' };
  }
  const [index, token,] = next.value;
  const origin: ArgumentOrigin = frame === undefined
    ? { tokenIndex: index }
    : { tokenIndex: frame.tokenIndex, argumentFile: { path: frame.path, line: index + 1 } };
  if (token.length < 2 || !token.startsWith('@') || token.startsWith('@@')) {
    return { kind: 'emit', token: token.startsWith('@@') ? token.slice(1) : token, origin };
  }
  return { kind: 'open', path: resolve(frame?.directory ?? cwd, token.slice(1)), origin };
}

function openArgumentFile(
  definition: CommandDefinition,
  files: readonly ArgumentFileFrame[],
  path: string,
  origin: ArgumentOrigin,
): ArgumentFileFrame {
  function fail(message: string): never {
    throw commandError(
      ErrorKind.InvalidArgumentFile,
      `${message}${fileLocation(origin)}`,
      definition,
      [definition.name],
      [],
      origin,
    );
  }
  if (files.length >= maxDepth) {
    fail(`argument file '${path}' exceeds the maximum nesting depth of ${maxDepth}`);
  }
  let canonicalPath: string;
  try {
    canonicalPath = realpathSync(path);
  } catch {
    fail(`could not resolve argument file '${path}'`);
  }
  // Only active ancestors count as cycles. A sibling may include the same file again.
  if (files.some((file) => file.canonicalPath === canonicalPath)) {
    fail(`argument file '${path}' includes itself`);
  }

  let bytes: Uint8Array;
  try {
    bytes = readArgumentFile(canonicalPath);
  } catch {
    fail(`could not read argument file '${path}' as a regular file`);
  }
  let contents: string;
  try {
    contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail(`argument file '${path}' is not valid UTF-8`);
  }

  const lines = contents.split(/\r\n|\n|\r/u);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  return { path, canonicalPath, directory: dirname(path), tokenIndex: origin.tokenIndex, lines: lines.entries() };
}

function readArgumentFile(path: string): Uint8Array {
  const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!fstatSync(file).isFile()) {
      throw new TypeError('Expected a regular file');
    }
    return readFileSync(file);
  } finally {
    closeSync(file);
  }
}

function fileLocation({ argumentFile }: ArgumentOrigin): string {
  return argumentFile === undefined ? '' : ` (from '${argumentFile.path}', line ${argumentFile.line})`;
}

export function locateArgumentFileError(error: CliError, origins: readonly ArgumentOrigin[]): CliError {
  const origin = error.tokenIndex === undefined ? undefined : origins[error.tokenIndex];
  if (origin === undefined || (origin.tokenIndex === error.tokenIndex && origin.argumentFile === undefined)) {
    return error;
  }

  const location = sanitizeDiagnostic(fileLocation(origin));
  const output = error.output.replace('\n', () => `${location}\n`);
  const { argumentName, commandPath, suggestions, relatedArguments } = error;
  return new CliError(error.kind, error.message + location, output, error.exitCode, {
    ...origin,
    ...(error.occurrence === undefined ? {} : { occurrence: error.occurrence }),
    ...(error.valuePath === undefined ? {} : { valuePath: error.valuePath }),
    ...(argumentName === undefined ? {} : { argumentName }),
    commandPath,
    suggestions,
    relatedArguments,
  });
}
