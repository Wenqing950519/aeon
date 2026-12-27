// Two unrelated kinds of randomness: unpredictable IDs and secrets, and a seeded generator that
// scenarios use so a world can be replayed from its seed.

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

export const systemRandom = (length) => crypto.getRandomValues(new Uint8Array(length));

export const lettersOf = (bytes) => [...bytes].map((byte) => BASE32[byte & 31]).join('');

export const randomText = (ctx, length) => lettersOf(ctx.random(length));

export const newId = (ctx, prefix) => `${prefix}_${randomText(ctx, 10)}`;

export const newSeed = (ctx) => ctx.random(4).reduce((total, byte) => total * 128 + (byte & 127), 0) + 1;

function hashSeed(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

// mulberry32: small, fast and identical on every JavaScript engine.
export function seededRng(seed) {
  let state = hashSeed(String(seed));
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const int = (limit) => Math.floor(next() * limit);
  return {
    int,
    pick: (list) => list[int(list.length)],
    shuffle(list) {
      const copy = [...list];
      for (let index = copy.length - 1; index > 0; index -= 1) {
        const other = int(index + 1);
        [copy[index], copy[other]] = [copy[other], copy[index]];
      }
      return copy;
    },
  };
}
