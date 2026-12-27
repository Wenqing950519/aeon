// Store immutable instructions separately from the clock shared by all clients.
// Only the admin detail view reads the entire roster.
import { AeonError } from './errors.mjs';
import { readObject, readText } from './input.mjs';
import { keepKeysOutOfContent } from './keys.mjs';

const prefix = (id) => 'instruction:' + id + ':';
const invalid = (zh, en) => new AeonError('invalid_input', { field: 'instructions', zh, en });

export function readInstructions(input, ids, hint) {
  if (input.instructions === undefined) return {};
  const selected = new Set(ids);
  const instructions = {};
  for (const [id, text] of Object.entries(readObject(input, 'instructions'))) {
    if (!selected.has(id)) throw invalid('只能寫給本場勾選的居民。', 'only selected residents may receive instructions');
    if (typeof text !== 'string') throw invalid('請填入文字。', 'each instruction must be text');
    const value = readText({ instruction: text }, 'instruction', { max: 1000, fallback: '' });
    if (value) instructions[id] = value;
  }
  if (hint && Object.keys(instructions).length) throw invalid('請勿同時設定共用閱讀方向。', 'cannot combine individual instructions with reading_hint');
  keepKeysOutOfContent(instructions);
  return instructions;
}

export function saveInstructions(tx, id, instructions) {
  for (const [resident, value] of Object.entries(instructions)) {
    tx.insert('settings', { key: prefix(id) + resident, value });
  }
}

export async function instructionFor(store, session, resident) {
  if (!session.instruction_count || !session.resident_ids.includes(resident)) return '';
  const row = await store.get('settings', { key: prefix(session.id) + resident });
  return row?.value ?? '';
}

export async function instructionsFor(store, session) {
  if (!session.instruction_count) return {};
  const start = prefix(session.id);
  const where = { key: { gt: start, lte: start + '~' } };
  const rows = await store.list('settings', { where, limit: 200 });
  const pairs = rows.map(({ key, value }) => [key.slice(start.length), value]);
  if (pairs.length !== session.instruction_count || pairs.some(([id]) => !session.resident_ids.includes(id))) throw new AeonError('data_damaged');
  return Object.fromEntries(pairs);
}
