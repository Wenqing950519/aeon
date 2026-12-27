// What the list of recent things on the first page says, and where each line leads.
const AEON = '_aeon';

// A batch writes many entries of one kind in a row. They become one line, so the rest stays in sight. What happened in
// two worlds stays apart, unless the worlds were opened together, and what is new never joins what was there before.
export function together(events, isNew) {
  const lines = [];
  for (const event of events) {
    const before = lines.at(-1)?.[0];
    const isAlike = before && before.kind === event.kind && (before.world_id === event.world_id || event.kind === 'world_created') && isNew(before.at) === isNew(event.at);
    if (isAlike) lines.at(-1).push(event);
    else lines.push([event]);
  }
  return lines;
}

// Where an entry can be looked at, as long as what it is about still exists.
export function placeOf({ kind, world_id: world, world_name: isThere, resident_name: knownAs, data }) {
  if (kind === 'alert_raised') return '#/alerts';
  if (kind.startsWith('assignment_')) return `#/tasks/${data.task_id}`;
  if (world !== AEON) return isThere ? `#/worlds/${world}` : null;
  if (kind.startsWith('key_')) return '#/connect';
  return knownAs && data.resident_id ? `#/residents/${data.resident_id}` : null;
}
