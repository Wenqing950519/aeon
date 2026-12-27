// What every list needs: rows by id, reading only the ones that are named, the place of a page, and the names of the
// people a row mentions.

// Where the page that was asked for starts. Past the end that is the last page, so a list that shrank never shows nothing.
export const pageStart = (from, limit, total) => Math.min(from, Math.max(0, Math.ceil(total / limit) - 1) * limit);

// Counting times by this many leading characters counts them by the hour.
export const HOUR = 'YYYY-MM-DDTHH'.length;

// The beginning of a text, for a row that only has to be recognised.
export const cut = (text, longest) => {
  const characters = [...text];
  return characters.length > longest ? `${characters.slice(0, longest - 1).join('')}…` : text;
};

// The rows whose `key` is one of these values. where: what else has to be true of them.
export async function rowsBy(store, table, { key, values, columns, where }) {
  const wanted = [...new Set(values.filter(Boolean))];
  const rows = wanted.length ? await store.list(table, { where: { ...where, [key]: { in: wanted } }, columns }) : [];
  return new Map(rows.map((row) => [row[key], row]));
}

export const rowsById = (store, table, ids, columns) => rowsBy(store, table, { key: 'id', values: ids, columns });

// One page through several groups of rows, all of one group before the next. groups: one `where` for each.
export async function readGroups(store, table, groups, { from, limit, order }) {
  const amounts = await Promise.all(groups.map((where) => store.count(table, where)));
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  const start = pageStart(from, limit, total);
  const rows = [];
  let before = 0;
  for (const [index, where] of groups.entries()) {
    const offset = Math.max(0, start - before);
    before += amounts[index];
    if (offset < amounts[index] && rows.length < limit) rows.push(...await store.list(table, { where, order, offset, limit: limit - rows.length }));
  }
  return { rows, total, from: start };
}

// How many rows there are for each of these values, also for the ones no row has.
export async function countEach(store, table, column, values, where = {}) {
  const found = await store.countBy(table, column, where);
  return Object.fromEntries(values.map((value) => [value, found.get(value) ?? 0]));
}

// { world: { code: { resident_id, name } } } for the given seats, so a short code such as "s02" can be shown as a name.
export async function namesAt(store, where) {
  const seats = await store.list('seats', { where });
  const residents = await rowsById(store, 'residents', seats.map(({ resident_id: id }) => id), ['id', 'name']);
  const places = new Map();
  for (const { world_id: worldId, seat, resident_id: id } of seats) {
    if (!places.has(worldId)) places.set(worldId, {});
    places.get(worldId)[seat] = { resident_id: id, name: residents.get(id).name };
  }
  return places;
}

// The same, only for the people that are mentioned by their code. rows: [{ world, text }]
export async function namesIn(store, rows) {
  const found = rows.filter(({ world, text }) => world && text).map(({ world, text }) => ({ world, codes: text.match(/\bs\d{2,3}\b/g) })).filter(({ codes }) => codes);
  if (!found.length) return new Map();
  return namesAt(store, { world_id: { in: [...new Set(found.map(({ world }) => world))] }, seat: { in: [...new Set(found.flatMap(({ codes }) => codes))] } });
}

// resident -> state -> how many tasks. Tasks for nobody in particular are under null. In this order one index answers it
// with a single walk; asked for the finished ones alone, the database sorts all of them first.
export const tasksPerResident = (store) => store.countBy('tasks', 'status', {}, { per: 'resident_id' });
