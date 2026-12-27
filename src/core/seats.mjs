// Who sits where in a world, and what they decided. Shared by the engine and everything that reads.
import { compareSeats } from '../templates/shape.mjs';

export async function namesOf(store, worldId) {
  const seats = await store.list('seats', { where: { world_id: worldId }, columns: ['seat', 'resident_id'] });
  const ids = seats.map((row) => row.resident_id);
  const people = await store.list('residents', { where: { id: { in: ids } }, columns: ['id', 'name'] });
  const names = new Map(people.map(({ id, name }) => [id, name]));
  return Object.fromEntries(seats.sort((a, b) => compareSeats(a.seat, b.seat)).map((row) => [row.seat, names.get(row.resident_id)]));
}

export async function decisionsOf(store, world) {
  const tasks = await store.list('tasks', { where: { world_id: world.id, kind: 'turn', round: world.round, status: { in: ['done', 'skipped'] } } });
  return Object.fromEntries(tasks.map((task) => [task.seat, task.result.action]));
}

// Text for a person: codes become names, and the API names given as hints disappear.
export const forPeople = (text, names) => text
  .replace(/（`[^`]*`）/g, '')
  .replace(/\bs\d{2,3}\b/g, (code) => names[code] ?? code)
  .replaceAll('`', '');
