import { editDistance } from '../help/diagnostics.js';

export interface Spelling {
  readonly value: string;
  readonly distance: number;
}

// Each source already yields its cheapest alternative first. Only materialize
// one pending item per source, preserving source order when scores tie.
export function* mergeRanked<T extends { distance: number; }>(sources: readonly Iterator<T>[]): Generator<T> {
  const heads = sources.map((source) => source.next());
  while (true) {
    let best = -1;
    let distance = Infinity;
    for (const [index, head,] of heads.entries()) {
      if (!head.done && head.value.distance < distance) {
        best = index;
        distance = head.value.distance;
      }
    }
    if (best < 0) {
      return;
    }
    yield heads[best]!.value;
    heads[best] = sources[best]!.next();
  }
}

// Bound quadratic work on arbitrary values. Compare Unicode code points, so
// an adjacent swap also counts as a single edit outside the BMP.
function letters(value: string) {
  return Array.from(value.slice(0, 256).toLowerCase());
}

/**
 * Missing inputs have no spelling preference. Stable ties retain declaration order.
 *
 * @param {string | undefined} raw - Original spelling, if supplied.
 * @param {readonly string[]} values - Candidate spellings.
 * @param {boolean} [nearbyOnly] - Whether to exclude distant matches.
 * @returns {Spelling[]} Candidates ordered by spelling distance.
 */
export function rankSpellings(raw: string | undefined, values: readonly string[], nearbyOnly = false): Spelling[] {
  const input = raw ? letters(raw) : [];
  const limit = nearbyOnly ? Math.max(1, Math.floor(input.length / 3)) : Infinity;
  return values
    .map((value) => ({
      value,
      distance: input.length ? editDistance(input, letters(value), true) : 0,
    }))
    .filter(({ distance }) => distance <= limit)
    .sort((a, b) => a.distance - b.distance);
}
