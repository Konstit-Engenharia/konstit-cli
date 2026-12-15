import { writeSync } from 'node:fs';

import type { OutputColor } from './color.js';
import type { OutputChannel } from './output.js';

import { styleText } from './style.js';

/** A synchronous sink whose return value is ignored. Promise-returning sinks are incompatible. */
// biome-ignore lint/suspicious/noConfusingVoidType: The union rejects async callbacks while accepting void callbacks and byte counts.
export type SyncOutputWriter = (chunk: string) => void | number;

/** Synchronous destinations for `HandlerContext.output`. */
export interface ConsoleWriters {
  /** Receives complete lines written by log, debug, and info. Defaults to standard output. */
  readonly stdout?: SyncOutputWriter;
  /** Receives complete lines written by warn and error. Defaults to standard error. */
  readonly stderr?: SyncOutputWriter;
}

/** Console destinations and filename formatting settings for one execution. */
export interface ConsoleOptions {
  /** Synchronous sinks for `HandlerContext.output` methods. */
  readonly output?: ConsoleWriters;
  /** Overrides LS_COLORS. False disables filename styling. Defaults to the environment. */
  readonly lsColors?: string | false;
}

/** Synchronous line-oriented output. Inspected values use the destination's color settings. */
export interface HandlerConsole {
  /** Writes a line to standard output. */
  log(...data: unknown[]): void;
  /** Writes a debug line to standard output. */
  debug(...data: unknown[]): void;
  /** Writes an informational line to standard output. */
  info(...data: unknown[]): void;
  /** Writes a warning line to standard error. */
  warn(...data: unknown[]): void;
  /** Writes an error line to standard error, using red when styling is enabled. */
  error(...data: unknown[]): void;
}

function formatConsole(data: readonly unknown[], colors: boolean): string {
  const inspect = (value: unknown) => Bun.inspect(value, { colors });
  const inspectValue = (value: unknown) => (typeof value === 'string' ? value : inspect(value));
  const first = data[0];
  if (data.length < 2 || typeof first !== 'string' || !first.includes('%')) {
    return data.map(inspectValue).join(' ');
  }

  let next = 1;
  const text = first.replace(/%[%sdifjoOc]/g, (token) => {
    if (token === '%%') {
      return '%';
    }
    if (next === data.length) {
      return token;
    }
    const value = data[next++];
    switch (token) {
      case '%s':
        return inspectValue(value);
      case '%d':
        return inspect(typeof value === 'bigint' ? value : typeof value === 'symbol' ? NaN : Number(value));
      case '%i':
        return inspect(typeof value === 'bigint' ? value : Number.parseInt(String(value)));
      case '%f':
        return inspect(Number.parseFloat(String(value)));
      case '%j':
        try {
          return JSON.stringify(value) ?? 'undefined';
        } catch (error) {
          if (error instanceof TypeError && error.message.includes('cyclic')) {
            return '[Circular]';
          }
          throw error;
        }
      case '%c':
        return '';
      default:
        return inspect(value);
    }
  });
  return [text, ...data.slice(next).map(inspectValue)].join(' ');
}

function writeConsole(channel: OutputChannel, text: string, writer: SyncOutputWriter | undefined): void {
  if (writer !== undefined) {
    writer(text);
    return;
  }
  const bytes = Buffer.from(text);
  const descriptor = channel === 'stdout' ? 1 : 2;
  let offset = 0;
  while (offset < bytes.length) {
    const written = writeSync(descriptor, bytes, offset, bytes.length - offset);
    if (written === 0) {
      throw new Error(`Console ${channel} write made no progress`);
    }
    offset += written;
  }
}

export function createConsole(
  writers: ConsoleWriters = {},
  colors: Readonly<Record<OutputChannel, OutputColor>>,
): HandlerConsole {
  const stdout = writers.stdout;
  const stderr = writers.stderr;
  const log = (...data: unknown[]): void => writeConsole('stdout', `${formatConsole(data, colors.stdout.enabled)}\n`, stdout);
  return Object.freeze({
    log,
    debug: log,
    info: log,
    warn: (...data: unknown[]) => writeConsole('stderr', `${formatConsole(data, colors.stderr.enabled)}\n`, stderr),
    error: (...data: unknown[]) => {
      const text = styleText(formatConsole(data, colors.stderr.enabled), { color: '#dc2626' }, colors.stderr);
      writeConsole('stderr', `${text}\n`, stderr);
    },
  });
}
