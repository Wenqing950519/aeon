// The next text a round still waits for: a person carries it to a chat AI and comes back for the one after it. Every text
// holds one resident. An AI that has read what somebody else knows cannot decide as if it had not.
import { mustFind } from './errors.mjs';
import { taskPrompt } from './prompt.mjs';
import { namesOf } from './seats.mjs';
import { compareSeats } from '../templates/shape.mjs';

// { round, kind, people, left, held, prompt }. people: whose answer the text asks for, with what it was made from.
// left: how many wait beyond this text, held: how many an AI is working on. `prompt` is null when nobody waits.
export async function roundPrompt(ctx, id) {
  const { store } = ctx;
  const world = mustFind(await store.get('worlds', { id }), 'world');
  const inRound = { world_id: id, round: world.round };
  const [waiting, held] = await Promise.all([
    store.list('tasks', { where: { ...inRound, status: 'open' }, columns: ['id', 'kind', 'seat', 'resident_id'] }),
    store.count('tasks', { ...inRound, status: 'claimed' }),
  ]);
  const place = { ...inRound, held };
  const task = waiting.find(({ kind }) => kind === 'host') ?? waiting.sort((a, b) => compareSeats(a.seat, b.seat))[0];
  if (!task) return { ...place, kind: 'turn', people: [], left: 0, prompt: null };
  const [{ prompt, step, memory_version, profile_version }, names] = await Promise.all([taskPrompt(ctx, task.id), namesOf(store, id)]);
  const person = { task_id: task.id, seat: task.seat, resident_id: task.resident_id, name: names[task.seat] ?? null, step, memory_version, profile_version };
  return { ...place, kind: task.kind, people: [person], left: waiting.length - 1, prompt };
}
