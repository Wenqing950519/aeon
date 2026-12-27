// What an AI was given stays with its answer, word for word. Most of it is the same from one answer to the next: the
// rules, a memory, what everybody in the world can see. Each of those parts is stored once, in `pieces`, and an answer
// points at it. Kept whole, a round of 144 residents took two megabytes, and such a world did not fit into a backup.
import { hashOf } from './canonical.mjs';
import { AEON_LOG } from './tx.mjs';

const POINTER = '$';
const WORTH = 160; // characters. A shorter part stays where it is.

const isBox = (value) => value !== null && typeof value === 'object';
export const pointersIn = (value) => {
  if (!isBox(value)) return [];
  if (typeof value[POINTER] === 'string') return [value[POINTER]];
  return Object.values(value).flatMap(pointersIn);
};
const usesTheSign = (value) => isBox(value) && (Object.hasOwn(value, POINTER) || Object.values(value).some(usesTheSign));

// Two places never share a piece, so that all pieces of a place can go when the place goes.
export const idOf = async (owner, content) => (await hashOf({ owner, content })).slice(0, 32);

const ownerOf = ({ world_id: world, resident_id: resident }) => world ?? resident ?? AEON_LOG;

async function foldInside(tx, owner, value) {
  if (!isBox(value)) return value;
  const parts = [];
  for (const [name, part] of Object.entries(value)) parts.push([name, await foldPart(tx, owner, part)]);
  return Array.isArray(value) ? parts.map(([, part]) => part) : Object.fromEntries(parts);
}

async function foldPart(tx, owner, value) {
  const content = await foldInside(tx, owner, value);
  const text = JSON.stringify(content);
  if (text.length < WORTH) return content;
  // The answers of one round share most of their parts. Working out an id takes longer than anything else here.
  const known = `${owner} ${text}`;
  if (!tx.pieces.has(known)) tx.pieces.set(known, { id: await idOf(owner, content), owner, content });
  return { [POINTER]: tx.pieces.get(known).id };
}

// The packet the way it stays with a finished task: with pointers, and the parts they point at on their way to the
// database. One that happens to use the sign of a pointer itself is kept as it is.
export async function fold(tx, task, packet) {
  const plain = JSON.parse(JSON.stringify(packet));
  return usesTheSign(plain) ? { packet: plain } : { given: await foldInside(tx, ownerOf(task), plain) };
}

function unfoldWith(value, contents) {
  if (!isBox(value)) return value;
  if (typeof value[POINTER] === 'string') return unfoldWith(contents.get(value[POINTER]) ?? null, contents);
  if (Array.isArray(value)) return value.map((part) => unfoldWith(part, contents));
  return Object.fromEntries(Object.entries(value).map(([name, part]) => [name, unfoldWith(part, contents)]));
}

// What the AI was given when it did this task. Tasks from before pieces hold all of it themselves.
export async function readGiven(store, { result }) {
  if (!result?.given) return result?.packet ?? null;
  const contents = new Map();
  let wanted = pointersIn(result.given);
  while (wanted.length) {
    const rows = await store.list('pieces', { where: { id: { in: [...new Set(wanted)] } }, columns: ['id', 'content'] });
    for (const { id, content } of rows) contents.set(id, content);
    wanted = rows.flatMap(({ content }) => pointersIn(content)).filter((id) => !contents.has(id));
  }
  return unfoldWith(result.given, contents);
}
