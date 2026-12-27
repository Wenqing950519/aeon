// Canonical JSON (sorted keys, no whitespace) and SHA-256, the basis of every fingerprint AEON keeps.

export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const hashOf = (value) => sha256(canonical(value));

const PIECE = 1024 * 1024;
const isHalf = (code) => code >= 0xd800 && code < 0xdc00; // of a character that takes two

// The fingerprint of a text too large to be held at once: the one of the fingerprints of its pieces.
export function startPrint() {
  const prints = [];
  let waiting = '';
  return {
    async add(text) {
      waiting += text;
      while (waiting.length > PIECE) {
        const end = isHalf(waiting.charCodeAt(PIECE - 1)) ? PIECE + 1 : PIECE;
        prints.push(await sha256(waiting.slice(0, end)));
        waiting = waiting.slice(end);
      }
    },
    end: async () => sha256([...prints, await sha256(waiting)].join('')),
  };
}

export const sameValue = (left, right) => canonical(left) === canonical(right);
