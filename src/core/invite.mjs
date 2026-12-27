// 讓 AI 連進來: a connection, and the first steps of the residents it is for, in one command. All of it happens or nothing.
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { onlyFields, readObject, readText } from './input.mjs';
import { addKey, isLifeKey, replaceSecret, showKey } from './keys.mjs';
import { permitPerson } from './life-scope.mjs';
import { beginWith, canGoOn, readResidents, readSteps } from './life-state.mjs';
import { transact } from './tx.mjs';

// Whoever could not do anything yet may begin. Everybody else keeps what they have, so nobody gets steps twice.
async function letBegin(tx, key, input) {
  if (!isLifeKey(key)) throw new AeonError('life_scope');
  onlyFields(input, ['residents', 'steps']);
  const ids = readResidents(input);
  for (const id of ids) permitPerson(key, id);
  const steps = readSteps(input);
  const lives = await tx.store.list('lives', { where: { resident_id: { in: ids } } });
  const going = new Set(lives.filter((life) => canGoOn(life, tx.at)).map(({ resident_id: id }) => id));
  const idle = ids.filter((id) => !going.has(id));
  if (idle.length) await beginWith(tx, idle, steps);
}

// request_id is a word of the one who asks. Whoever got no answer sends the very same request again: the connection is
// there already and everybody has begun, so all that is left to give is a code, the first one having reached nobody.
export async function createKey(ctx, { start, request_id: name, ...input }) {
  const request = name === undefined ? null : await hashOf([readText({ request_id: name }, 'request_id', { max: 80 }), start, input]);
  const { key: { id }, secret, code } = await transact(ctx, async (tx) => {
    const known = request && await tx.store.get('keys', { request });
    if (known) return replaceSecret(tx, known);
    const made = await addKey(tx, input, request);
    if (start !== undefined) await letBegin(tx, made.key, readObject({ start }, 'start'));
    return made;
  });
  return { secret, code, key: await showKey(ctx, id) };
}
