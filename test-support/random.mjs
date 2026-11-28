// A small seeded generator for property tests, with no dependency. Every run
// picks a seed (or takes LEDGER_SEED), and a failure names it, so any failing
// case can be replayed exactly: LEDGER_SEED=<seed> npm test

/** mulberry32: a fast 32-bit generator, good enough to explore inputs. */
export function random(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    bool: (p = 0.5) => next() < p,
    pick: (list) => list[int(0, list.length - 1)],
    /** A calendar date between two YYYY-MM-DD dates, both included. */
    date(from, to) {
      const start = Date.parse(`${from}T00:00:00Z`);
      const days = Math.round((Date.parse(`${to}T00:00:00Z`) - start) / 86400000);
      return new Date(start + int(0, days) * 86400000).toISOString().slice(0, 10);
    },
    /** `total` split into `parts` positive integers. */
    split(total, parts) {
      const cuts = new Set();
      while (cuts.size < parts - 1) cuts.add(int(1, total - 1));
      const points = [0, ...[...cuts].sort((a, b) => a - b), total];
      return points.slice(1).map((point, i) => point - points[i]);
    },
  };
}

export const SEED = process.env.LEDGER_SEED !== undefined ? Number(process.env.LEDGER_SEED) >>> 0 : (Date.now() ^ Math.floor(Math.random() * 2 ** 32)) >>> 0;

/**
 * Run `body` on `runs` generated cases. Case i of a run is always the same for the same
 * seed. On a failure the error names the property, the case and the seed to replay.
 */
export function forAll(name, body, { runs = 60, seed = SEED } = {}) {
  for (let i = 0; i < runs; i += 1) {
    const caseSeed = (seed + Math.imul(i, 0x9e3779b9)) >>> 0;
    try {
      body(random(caseSeed), i);
    } catch (error) {
      error.message = `${name}: case ${i} of ${runs} failed; replay with LEDGER_SEED=${seed} npm test\n${error.message}`;
      throw error;
    }
  }
}
