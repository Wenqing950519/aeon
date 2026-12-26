// Checks the rows of a backup against each other before anything is replaced. A file can have a
// correct fingerprint and still be made up, and a world that does not hold together would answer
// every later export or settlement with an error.
import { isObject } from './input.mjs';
import { templateById } from '../templates/index.mjs';
import { isSeatName } from '../templates/shape.mjs';
import { hasFields, isListOf, isOneOf, isText, isWhole } from '../templates/soundness.mjs';

const DECISIONS = ['decision', 'step'];
const ANSWERED = ['done', 'skipped'];

const isWorldRow = hasFields({
  id: isText, name: isText, purpose: isText, guidelines: isText, config: isObject, seed: isWhole, round: isWhole, revision: isWhole,
  limits: hasFields({ max_rounds: isWhole }), mode: isOneOf('auto', 'manual'),
  status: isOneOf('draft', 'running', 'paused', 'limit_reached', 'finished'), round_status: isOneOf('idle', 'collecting', 'ready', 'hosting'),
});

const isCreation = hasFields({ settings: isObject, limits: isObject, seats: isListOf(hasFields({ seat: isSeatName, resident_id: isText })) });

const isStep = hasFields({ action: isObject, observation: isObject });

function isEvent({ kind, round, actor, data }) {
  if (!isText(kind) || !isWhole(round) || !isObject(actor) || !isObject(data)) return false;
  if (DECISIONS.includes(kind)) return isSeatName(data.seat) && hasFields({ kind: isText })(data.action);
  return data.seat == null || isSeatName(data.seat);
}

function isTask({ kind, status, round, seat, result }) {
  if (!isWhole(round) || !(seat == null || isSeatName(seat)) || !(result === null || isObject(result))) return false;
  if (kind === 'assignment' && status === 'done') return isObject(result?.report);
  if (kind !== 'turn') return true;
  if (!isListOf(isStep)(result?.steps ?? [])) return false;
  return isSeatName(seat) && (!ANSWERED.includes(status) || isObject(result?.action) || Boolean(result?.steps));
}

// Rows that every page relies on: each resident has the memory it points at, each seat has its resident and world.
export function isSoundOverall({ residents, memory_versions: versions, seats, worlds, tasks, events }) {
  const known = (rows) => new Set(rows.map(({ id }) => id));
  const people = known(residents);
  const places = known(worlds);
  const memories = new Map(versions.map((version) => [version.id, version]));
  return events.every(isEvent) && tasks.every(isTask)
    && versions.every(({ items }) => Array.isArray(items))
    && residents.every(({ id, name, head_version: head }) => isText(name) && memories.get(head)?.resident_id === id)
    && seats.every((row) => isSeatName(row.seat) && people.has(row.resident_id) && places.has(row.world_id)
      && (row.memory_version == null || memories.has(row.memory_version)));
}

function isSoundLog(events, seats) {
  const [created] = events;
  return created?.kind === 'world_created' && isCreation(created.data)
    && created.data.seats.length === seats.length && created.data.seats.every(({ seat }) => seats.includes(seat))
    && events.every(({ data }) => data.seat == null || seats.includes(data.seat));
}

// Answers of a round that is not settled yet are applied later, so they must be legal now.
function areAnswersLegal(world, tasks, template) {
  if (template.meta.mode === 'episode' || world.round_status === 'idle') return true;
  return tasks.filter(({ kind, round, status }) => kind === 'turn' && round === world.round && ANSWERED.includes(status))
    .every(({ seat, result }) => template.check(world.state, seat, result.action) === null);
}

function isSoundWorld(world, { seats, events, tasks }) {
  if (!isWorldRow(world)) return false;
  const template = templateById(world.template);
  const names = seats.map(({ seat }) => seat);
  return names.length > 0 && new Set(names).size === names.length
    && isSoundLog([...events].sort((left, right) => left.seq - right.seq), names)
    && tasks.every(({ seat }) => seat == null || names.includes(seat))
    && template.isState(world.state, names)
    && areAnswersLegal(world, tasks, template);
}

// The first world that does not hold together, or undefined. Call isSoundOverall first.
export function findUnsoundWorld({ worlds, seats, events, tasks }) {
  const [seatsOf, eventsOf, tasksOf] = [seats, events, tasks].map((rows) => Map.groupBy(rows, (row) => row.world_id));
  return worlds.find((world) => {
    const rows = { seats: seatsOf.get(world.id) ?? [], events: eventsOf.get(world.id) ?? [], tasks: tasksOf.get(world.id) ?? [] };
    try {
      return !isSoundWorld(world, rows);
    } catch {
      return true; // An unknown template, or a state so odd that looking at it fails.
    }
  });
}
