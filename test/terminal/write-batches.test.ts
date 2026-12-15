import {
  expect,
  test,
} from 'bun:test';
import assert from 'node:assert/strict';

import {
  command,
  writeBatches,
} from '../../src';

async function* batches<T>(...values: (readonly T[])[]) {
  yield* values;
}

const closed = Object.assign(new Error('pipe closed'), { code: 'EPIPE' });

test('flushes whole records at 65,536 UTF-16 code units and at batch boundaries', async () => {
  const prefix = 'a'.repeat(65_533);
  const chunks: string[] = [];
  await writeBatches(batches([prefix, '😀', 'b', 'tail'], [], [''], ['next', '', '\r\n']), {
    serialize: (text) => text,
    write: (chunk) => chunks.push(chunk),
  });
  expect(chunks).toEqual([prefix + '😀b', 'tail', 'next\r\n']);
});

test('keeps records intact when they cross or exceed the threshold', async () => {
  const chunks: string[] = [];
  await writeBatches(batches(['a', 'bcd', 'longer', 'end']), {
    bufferSize: 3,
    serialize: (text) => text,
    write: (chunk) => chunks.push(chunk),
  });
  expect(chunks).toEqual(['abcd', 'longer', 'end']);
});

test('awaits each write before serializing more records, pulling another batch or finishing', async () => {
  const events: string[] = [];
  async function* source() {
    yield [12, 3];
    events.push('next');
    yield [4];
  }

  await writeBatches(source(), {
    bufferSize: 2,
    serialize(value) {
      events.push(`serialize ${value}`);
      return String(value);
    },
    async write(chunk) {
      await Promise.resolve();
      events.push(`wrote ${chunk}`);
      return chunk.length;
    },
  });
  expect(events).toEqual(['serialize 12', 'wrote 12', 'serialize 3', 'wrote 3', 'next', 'serialize 4', 'wrote 4']);
});

test('stops mid-batch on a rejected stdout EPIPE and closes the source before the handler succeeds', async () => {
  const events: string[] = [];
  async function* source() {
    try {
      yield ['first', 'second'];
      yield ['third'];
    } finally {
      events.push('closed');
    }
  }
  const cli = command('lines', {
    handler: (_args, { stdout }) =>
      writeBatches(source(), {
        bufferSize: 1,
        brokenPipe: 'stop',
        serialize(record) {
          events.push(record);
          return `${record}\n`;
        },
        write: stdout,
      }),
  });
  const status = await cli.run({
    argv: [],
    stdout(chunk) {
      events.push(chunk);
      return Promise.reject(closed);
    },
    stderr: (chunk) => events.push(chunk),
  });
  expect(status).toBe(0);
  expect(events).toEqual(['first', 'first\n', 'closed']);
});

test('stops before the next batch on a synchronous EPIPE during the boundary flush', async () => {
  async function* source() {
    yield ['one'];
    throw new Error('unexpected next batch');
  }
  await writeBatches(source(), {
    brokenPipe: 'stop',
    serialize: String,
    write() {
      throw closed;
    },
  });
});

test('preserves writer failures by default and only suppresses EPIPE when requested', async () => {
  const failure = new Error('write failed');
  await assert.rejects(
    writeBatches(batches([1]), {
      serialize: String,
      write: () => Promise.reject(closed),
    }),
    (error) => error === closed,
  );
  await assert.rejects(
    writeBatches(batches([1]), {
      brokenPipe: 'stop',
      serialize: String,
      write() {
        throw failure;
      },
    }),
    (error) => error === failure,
  );
});

test('propagates EPIPE from the source and serializer even in stop mode', async () => {
  async function* source() {
    yield [];
    throw closed;
  }
  const options = { brokenPipe: 'stop', write: () => assert.fail('unexpected write') } as const;
  await assert.rejects(writeBatches(source(), { ...options, serialize: String }), (error) => error === closed);
  await assert.rejects(
    writeBatches(batches([1]), {
      ...options,
      serialize() {
        throw closed;
      },
    }),
    (error) => error === closed,
  );
});

test.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])(
  'rejects invalid bufferSize %s before reading input',
  async (bufferSize) => {
    let started = false;
    async function* source() {
      started = true;
      yield [1];
    }
    await assert.rejects(writeBatches(source(), { bufferSize, serialize: String, write: () => {} }), RangeError);
    expect(started).toBe(false);
  },
);
