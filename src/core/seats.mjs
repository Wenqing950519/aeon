// Who sits where in a world, and what they decided. Shared by the engine and everything that reads.

export async function namesOf(store, worldId) {
  const names = {};
  for (const { seat, resident_id: id } of await store.list('seats', { where: { world_id: worldId }, order: 'seat' })) {
    names[seat] = (await store.get('residents', { id })).name;
  }
  return names;
}

export async function decisionsOf(store, world) {
  const tasks = await store.list('tasks', { where: { world_id: world.id, kind: 'turn', round: world.round, status: { in: ['done', 'skipped'] } } });
  return Object.fromEntries(tasks.map((task) => [task.seat, task.result.action]));
}

// Text for a person: codes become names, and the API names given as hints disappear.
export const forPeople = (text, names) => text
  .replace(/（`[^`]*`）/g, '')
  .replace(/\bs\d\d\b/g, (code) => names[code] ?? code)
  .replaceAll('`', '');
