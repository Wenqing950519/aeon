// One-time codes. What a person pastes to an AI holds a code and never a key: the AI trades the code for the key once,
// so a saved conversation keeps nothing that still works. The key is worked out from the code and a random part kept
// here. The code alone is not enough, this database alone is not enough, and using the code removes the random part.
import { sha256 } from './canonical.mjs';
import { lettersOf, randomText } from './random.mjs';
import { isoTime } from './tx.mjs';

const PREFIX = 'aeon_';
const DAY = 86_400_000;
const CODE_DAYS = 3;

const bytesOf = (hex) => hex.match(/../g).map((pair) => Number.parseInt(pair, 16));
const inGroups = (code) => code.match(/.{5}/g).join('-');

export const plainCode = (code) => code.toLowerCase().replaceAll(/[^a-z2-7]/g, '');

export const secretFrom = async (code, salt) => PREFIX + lettersOf(bytesOf(await sha256(`${salt}:${code}`)));

// What the admin sees once (secret, code), and the columns that go into the row of the key.
export async function makeSecret(ctx, expiresAt) {
  const code = randomText(ctx, 20);
  const salt = randomText(ctx, 32);
  const secret = await secretFrom(code, salt);
  const until = isoTime(ctx.now() + CODE_DAYS * DAY);
  const columns = {
    hash: await sha256(secret), hint: secret.slice(-4),
    code_hash: await sha256(code), code_salt: salt, code_until: until < expiresAt ? until : expiresAt,
  };
  return { secret, code: inGroups(code), columns };
}

// Whether the code of this key can still be used. Keys from before there were codes have none.
export function codeStatus(key, now) {
  if (!key.code_hash) return null;
  if (!key.code_salt) return 'used';
  return key.code_until <= isoTime(now) ? 'expired' : 'waiting';
}
