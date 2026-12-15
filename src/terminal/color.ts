import type { ColorMode } from '../command/parse.js';
import type { RunOptions } from '../command/types.js';
import type {
  OutputChannel,
  OutputWriter,
} from './output.js';

import {
  readEnv,
  type Environment,
} from '../command/environment.js';

export type AnsiColorFormat = 'ansi-16' | 'ansi-256' | 'ansi-16m';

export interface OutputColor {
  readonly enabled: boolean;
  readonly format: AnsiColorFormat;
}

/**
 * Resolves color for the actual destination, including independently captured streams.
 *
 * @param {OutputChannel} channel - Destination stream.
 * @param {ColorMode | undefined} mode - Requested color policy.
 * @param {boolean | undefined} color - Explicit color override.
 * @param {OutputWriter | undefined} writer - Custom output destination.
 * @param {Environment} [env] - Environment for this invocation.
 * @returns {OutputColor} Color settings for the destination.
 */
export function resolveOutputColor(
  channel: OutputChannel,
  mode: ColorMode | undefined,
  color: boolean | undefined,
  writer: OutputWriter | undefined,
  env?: Environment,
): OutputColor {
  const environment = env ?? Bun.env;
  if (readEnv(environment, 'NO_COLOR') !== undefined || mode === 'never') {
    return { enabled: false, format: 'ansi-16' };
  }
  const requested = mode === 'always' ? true : color;
  if (requested !== undefined) {
    return { enabled: requested, format: 'ansi-16m' };
  }
  const stream = process[channel];
  const enabled = writer === undefined && stream.isTTY === true && readEnv(environment, 'TERM') !== 'dumb';
  const depth = enabled ? (stream.getColorDepth?.(env) ?? 4) : 4;
  return {
    enabled,
    format: depth >= 24 ? 'ansi-16m' : depth >= 8 ? 'ansi-256' : 'ansi-16',
  };
}

/**
 * The parsed color flag uses stdout capability independently of output capture.
 *
 * @param {Pick<RunOptions, 'color' | 'env'>} options - Runner color and output settings.
 * @returns {boolean} Whether the handler should emit color.
 */
export function handlerColorEnabled(options: Pick<RunOptions, 'color' | 'env'>): boolean {
  return resolveOutputColor('stdout', undefined, options.color, undefined, options.env).enabled;
}
