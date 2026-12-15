/** Receives one output chunk. The runner awaits the result and ignores its value. */
export type OutputWriter = (chunk: string) => unknown;

export interface WriteBatchesOptions<T> {
  /** Receives each buffered chunk in order. */
  readonly write: OutputWriter;
  /** Produces the complete record, including any delimiter or newline. */
  readonly serialize: (record: T) => string;
  /** Flush threshold in UTF-16 code units. Defaults to 65,536. */
  readonly bufferSize?: number;
  /** Set to 'stop' to end successfully on a writer's EPIPE. Defaults to 'throw'. */
  readonly brokenPipe?: 'stop' | 'throw';
}

interface BufferingBatch {
  readonly phase: 'buffering';
  readonly parts: string[];
  length: number;
}

interface StoppedBatch {
  readonly phase: 'stopped';
}

type BatchWriteState = BufferingBatch | StoppedBatch;

/**
 * Writes whole records, awaiting each chunk and flushing at every batch boundary.
 *
 * @param {AsyncIterable<readonly T[]>} batches - Record batches in output order.
 * @param {WriteBatchesOptions<T>} options - Writer, serialization and buffering policy.
 */
export async function writeBatches<T>(
  batches: AsyncIterable<readonly T[]>,
  { write, serialize, bufferSize = 64 * 1024, brokenPipe = 'throw' }: WriteBatchesOptions<T>,
): Promise<void> {
  if (!Number.isSafeInteger(bufferSize) || bufferSize < 1) {
    throw new RangeError('bufferSize must be a positive safe integer');
  }

  let state: BatchWriteState = { phase: 'buffering', parts: [], length: 0 };

  async function flush(buffer: BufferingBatch): Promise<BatchWriteState> {
    const chunk = buffer.parts.join('');
    buffer.parts.length = 0;
    buffer.length = 0;
    try {
      await write(chunk);
      return buffer;
    } catch (error) {
      if (
        brokenPipe === 'stop'
        && typeof error === 'object'
        && error !== null
        && 'code' in error
        && error.code === 'EPIPE'
      ) {
        return { phase: 'stopped' };
      }
      throw error;
    }
  }

  for await (const batch of batches) {
    for (const record of batch) {
      const text = serialize(record);
      if (text.length === 0) {
        continue;
      }
      state.parts.push(text);
      state.length += text.length;
      if (state.length >= bufferSize) {
        state = await flush(state);
        if (state.phase === 'stopped') {
          return;
        }
      }
    }
    if (state.length > 0) {
      state = await flush(state);
      if (state.phase === 'stopped') {
        return;
      }
    }
  }
}

export type OutputChannel = 'stdout' | 'stderr';

export async function writeOutput(channel: OutputChannel, chunk: string, writer?: OutputWriter): Promise<void> {
  if (writer === undefined) {
    await Bun.write(Bun[channel], chunk);
  } else {
    await writer(chunk);
  }
}
