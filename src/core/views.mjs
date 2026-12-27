// Read models for the pages of a single task and a single world. The lists have files of their own.
import { hashOf } from './canonical.mjs';
import { mainListName } from './eras.mjs';
import { mustFind } from './errors.mjs';
import { helpersFor } from './helpers.mjs';
import { isStudy } from './identity.mjs';
import { namesAt, rowsById } from './lookup.mjs';
import { readOutcome } from './outcome.mjs';
import { buildPacket } from './packet.mjs';
import { readGiven } from './pieces.mjs';
import { describeTasks, unfinishedOf } from './task-lists.mjs';
import { describeTidy } from './tidy.mjs';
import { describeWorlds } from './world-lists.mjs';
import { templateById } from '../templates/index.mjs';
import { compareSeats } from '../templates/shape.mjs';

export async function taskDetail(ctx, id) {
  const task = mustFind(await ctx.store.get('tasks', { id }), 'task');
  const { store } = ctx;
  const result = { ...task.result };
  for (const own of ['given', 'packet', 'sent', 'sent_hash']) delete result[own];
  const [described] = await describeTasks(store, [task]);
  const people = task.world_id ? (await namesAt(store, { world_id: task.world_id })).get(task.world_id) : {};
  const { template, ...world } = (await rowsById(store, 'worlds', [task.world_id], ['id', 'status', 'round', 'round_status', 'template'])).get(task.world_id) ?? {};
  return {
    task: { ...described, people, result: task.result && result },
    // The world it belongs to, and what else is still open there.
    world: template ? { ...world, template_name: templateById(template).meta.name } : null,
    waiting: template ? (await unfinishedOf(store, task.world_id)).map(({ id: other, kind, status, resident_name: name }) => ({ id: other, kind, status, resident_name: name })) : [],
    // Waiting: what an AI would receive now. Finished: what it was given when it decided.
    packet: ['open', 'claimed'].includes(task.status) ? await buildPacket(store, task) : await readGiven(store, task),
    tidy: await describeTidy(store, task),
    helpers: await helpersFor(ctx, task.status === 'open' ? [task] : []),
  };
}

const SEAT_STATUS = { open: 'waiting', claimed: 'working', done: 'submitted', skipped: 'skipped', cancelled: 'cancelled' };

async function describePeople(store, world) {
  const [tasks, seats] = await store.readAll([
    { table: 'tasks', where: { world_id: world.id, kind: 'turn', round: world.round }, columns: ['id', 'seat', 'status', 'outcome'] },
    { table: 'seats', where: { world_id: world.id } },
  ]);
  const residents = await rowsById(store, 'residents', seats.map(({ resident_id: id }) => id), ['id', 'name', 'color', 'status', 'head_version']);
  const versionOf = ({ memory_version: pinned, resident_id: id }) => pinned ?? residents.get(id).head_version;
  const memories = await rowsById(store, 'memory_versions', seats.map(versionOf), ['id', 'seq', 'size']);
  const turns = new Map(tasks.map((task) => [task.seat, task]));
  return seats.sort((left, right) => compareSeats(left.seat, right.seat)).map((place) => {
    const { name, color, status } = residents.get(place.resident_id);
    const task = turns.get(place.seat);
    const memory = memories.get(versionOf(place));
    return {
      seat: place.seat, resident_id: place.resident_id, name, color, resident_status: status,
      round_status: task ? SEAT_STATUS[task.status] : 'resting',
      task_id: task?.id ?? null, steps: readOutcome(task?.outcome)?.steps ?? null,
      memory: { version_id: memory.id, number: memory.seq, items: memory.size, frozen: Boolean(place.memory_version) },
    };
  });
}

// Who ruled each round; `same_key_as_residents` means that key had also decided for a resident.
async function listRulings(store, id) {
  const events = await store.list('events', { where: { world_id: id, kind: 'ruling' }, order: 'seq', columns: ['round', 'data'] });
  return events.map(({ round, data }) => ({ round, via: data.via, client: data.client, model: data.model, same_key_as_residents: data.same_key_as_residents }));
}

// A study may seat people from other eras. Only its own log says from which.
async function addEras(ctx, id, people) {
  const { store } = ctx;
  if (!isStudy(id)) return;
  const created = await store.get('events', { world_id: id, kind: 'world_created' });
  for (const person of people) person.era = created.data.seats.find((s) => s.seat === person.seat)?.era ?? mainListName(ctx);
}

export async function worldDetail(ctx, id) {
  const { store } = ctx;
  const { state, ...row } = mustFind(await store.get('worlds', { id }), 'world');
  const people = await describePeople(store, row);
  await addEras(ctx, id, people);
  const names = Object.fromEntries(people.map(({ seat, name }) => [seat, name]));
  const [[world], tasks, rulings, decisions] = await Promise.all([
    describeWorlds(store, [row]),
    unfinishedOf(store, id),
    listRulings(store, id),
    store.list('events', { where: { world_id: id, kind: 'decision' }, order: 'seq', columns: ['round', 'data'] }),
  ]);
  return {
    world: { ...world, people: Object.fromEntries(people.map(({ seat, resident_id: resident, name }) => [seat, { resident_id: resident, name }])), state_hash: await hashOf(state) },
    people,
    tasks,
    helpers: await helpersFor(ctx, tasks.filter(({ status }) => status === 'open')),
    rulings,
    board: templateById(world.template).board(state, names, decisions.map(({ round, data }) => ({ round, seat: data.seat, action: data.action }))),
  };
}
