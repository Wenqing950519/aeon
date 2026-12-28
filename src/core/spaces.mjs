// The directory is global. Every domain operation below it receives one store only.
// A new installation uses its original tables for daily life. At the explicit cutover
// the existing installation keeps those tables as 'legacy' and gets a fresh 'daily'.
import { sha256 } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { onlyFields, readFlag, readText } from './input.mjs';
import { randomText } from './random.mjs';
import { isoTime } from './tx.mjs';
import { ConflictError, DoubleError } from '../store/schema.mjs';

export const DAILY_NAME = '創世紀';
const HOME = { id: 'daily', name: DAILY_NAME, archived: false, created_at: null };
const invalid = (zh) => new AeonError('invalid_input', { field: 'name', zh, en: 'is not available for this space' });

export async function listSpaces(ctx, current) {
  const rows = (await ctx.store.spaces()).map((space) =>
    space.id === HOME.id && space.name === '紀元一 · 日常生活' ? { ...space, name: DAILY_NAME } : space);
  const spaces = rows.some((s) => s.id === HOME.id) ? rows : [HOME, ...rows];
  return { current, spaces };
}

function nameOf(input) {
  const name = readText(input, 'name', { max: 40 }).normalize('NFC');
  if (name === DAILY_NAME) throw invalid('已保留給日常生活，請換個名稱。');
  return name;
}

async function record(space, action) {
  try {
    await action();
    return { space };
  } catch (error) {
    if (error instanceof DoubleError) throw invalid('已經用過了，請換個名稱。');
    if (error instanceof ConflictError) throw new AeonError('space_unavailable');
    throw error;
  }
}

export function newSpace(ctx, input) {
  onlyFields(input, ['name']);
  const space = { id: 's' + randomText(ctx, 10), name: nameOf(input), archived: false, created_at: isoTime(ctx.now()) };
  return record(space, () => ctx.store.createSpace(space));
}

export async function editSpace(ctx, id, input) {
  onlyFields(input, ['name', 'archived']);
  if (id === HOME.id) throw invalid('創世紀固定保留，不能更名或封存。');
  const before = (await ctx.store.spaces()).find((s) => s.id === id);
  if (!before) throw new AeonError('space_unavailable');
  const name = Object.hasOwn(input, 'name') ? nameOf(input) : before.name;
  const space = { ...before, name, archived: readFlag(input, 'archived', before.archived) };
  return record(space, () => ctx.store.editSpace(id, space, before));
}

export function forSpace(ctx, rows, id) {
  const space = rows.find((s) => s.id === id);
  if (!space && id === HOME.id) return ctx;
  if (!space || space.archived) throw new AeonError('space_unavailable');
  return { ...ctx, space, research: id !== HOME.id, store: ctx.store.inSpace(id), copies: null };
}

export const dailySpace = async (ctx) => forSpace(ctx, await ctx.store.spaces(), HOME.id);

// A connection keeps working with the same URL and client across switches. Resolve
// the credential server-side before authenticating it in its own space.
export async function forConnection(ctx, column, value) {
  if (!value || !ctx.store.spaceFor) return ctx;
  const owner = await ctx.store.spaceFor(column, await sha256(value));
  if (!owner) return ctx;
  const rows = await ctx.store.spaces();
  const id = owner === 'root' ? (rows.some((s) => s.id === 'legacy') ? 'legacy' : HOME.id) : owner;
  return forSpace(ctx, rows, id);
}
