// Only project evidence for the acting seat. A world key never needs the source
// identity of a copy, the private record of a contact, or an unassigned page.
import { corpusContexts } from './corpus.mjs';
import { sourceKind } from './eras.mjs';
import { AeonError } from './errors.mjs';
import { isStudy } from './identity.mjs';
import { ledgerSnapshots } from './ledgers.mjs';
import { rowsById } from './lookup.mjs';
import { copyContext } from './research.mjs';
import { spaceContexts } from './space-people.mjs';

const FIELDS = ['beliefs', 'impressions', 'relations'];
const normal = (text) => text.normalize('NFKC').toLowerCase();
const rowText = ({ id, value: { text, score, confidence } }) => ({ id, text, score, confidence });

// Approvals are ordered by memory version, even if two share a clock tick.
// Walk newest first so a later approval cannot erase the entry a held task saw.
function atVersion(rows, memory, versions) {
  const selected = new Map();
  for (const row of rows) {
    if (row.resident_id !== memory.resident_id || selected.has(row.subject)) continue;
    const id = row.value.version_id;
    const version = id === memory.id ? memory : versions.get(id);
    if (version?.resident_id === memory.resident_id && version.seq <= memory.seq) selected.set(row.subject, row);
  }
  return [...selected.values()];
}

async function liveInputs(store, memories) {
  const ids = [...memories.keys()];
  const [history, lives] = await Promise.all([ledgerSnapshots(store, ids, { history: true }), spaceContexts(store, ids)]);
  const earlier = new Set();
  for (const [id, entries] of history) {
    for (const row of FIELDS.flatMap((field) => entries[field])) {
      if (row.value.version_id !== memories.get(id).id) earlier.add(row.value.version_id);
    }
  }
  const versions = await rowsById(store, 'memory_versions', [...earlier], ['id', 'resident_id', 'seq']);
  return new Map(ids.map((id) => {
    const source = history.get(id);
    const ledgers = source && Object.fromEntries(FIELDS.map((field) => [field, atVersion(source[field], memories.get(id), versions)]));
    return [id, { source_id: id, context: lives.get(id), ledgers }];
  }));
}

// An explicit assignment replaces the sample's default, including an empty
// assignment. No sample, e.g. a blank seat, can still receive assigned pages.
function assigned(study, seat, life) {
  if (study.exposed === undefined) return life?.corpus_id ? life : null;
  return study.exposed.includes(seat) ? study : null;
}

async function studyInputs(store, world, places, ids, topic) {
  const [copies, [creation]] = await store.readAll([
    { table: 'research_copies', where: { world_id: world.id } },
    { table: 'events', where: { world_id: world.id, seq: 1 }, columns: ['data'] },
  ]);
  const study = creation.data.settings.research;
  const active = copies.filter((copy) => ids.has(copy.resident_id));
  const needed = active.filter((copy) => copy.condition !== 'baseline' && sourceKind(copy.source_id) === 'living');
  const samples = await rowsById(store, 'snapshots', needed.map((copy) => copy.snapshot_id), ['id', 'resident_id', 'life']);
  const inputs = new Map();
  const readings = new Map();
  const bySource = new Map(copies.map((copy) => [copy.source_id, places.get(copy.resident_id)]));
  for (const copy of active) {
    const { resident_id: id, source_id, condition } = copy;
    const sample = samples.get(copy.snapshot_id);
    if (condition !== 'baseline' && sourceKind(source_id) === 'living' && sample?.resident_id !== source_id) throw new AeonError('snapshot_changed');
    const life = sample?.life;
    const context = copyContext(copy, life);
    const reference = condition === 'baseline' ? null : assigned(study, places.get(id), life);
    if (reference) readings.set(id, reference);
    inputs.set(id, { context, source_id, ledgers: life?.ledgers, condition });
  }
  if (inputs.size !== ids.size) throw new AeonError('snapshot_changed');
  const pages = await corpusContexts(store, [...readings.values()].map((row) => row.corpus_id), topic);
  for (const [id, reference] of readings) {
    const corpus = pages.get(reference.corpus_id);
    if (!corpus || corpus.corpus_hash !== reference.corpus_hash) throw new AeonError('snapshot_changed');
    inputs.get(id).corpus = corpus;
  }
  return { inputs, bySource };
}

function visibleText(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return Object.values(value).map(visibleText).join('\n');
}

const letter = (char) => /[\p{Script=Latin}\p{N}_]/u.test(char ?? '');

function mentions(scene, label) {
  const term = normal(label);
  if (!term) return false;
  for (let at = scene.indexOf(term); at >= 0; at = scene.indexOf(term, at + 1)) {
    if (letter(term[0]) && letter(scene[at - 1])) continue;
    if (letter(term.at(-1)) && letter(scene[at + term.length])) continue;
    return true;
  }
  return false;
}

function related(scene, { subject, value }) {
  if (mentions(scene, subject)) return true;
  const words = normal(subject + ' ' + value.text).match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  return words.some((word) => mentions(scene, word));
}

// Matches use only public purpose and the resident's own view and history.
// In particular, neither another desk nor an unobserved catalogue can bias retrieval.
function project(input, bySource, topic, { view, history }) {
  const { context, source_id, ledgers, condition, corpus } = input;
  if (!ledgers && !corpus) return context;
  const scene = normal(topic + '\n' + visibleText([view, history]));
  // One lesson can support several entries. All its visibility constraints
  // follow each entry, even when its other entries have since been superseded.
  const own = (field) => (ledgers?.[field] ?? []).filter(({ resident_id, value }) => resident_id === source_id
    && (!value.peer || bySource.has(value.peer))
    && (!value.entity || (condition !== 'no_preferences' && mentions(scene, value.entity))));
  const beliefs = own('beliefs').filter((row) => related(scene, row)).slice(0, 4);
  const impressions = condition === 'no_preferences' ? [] :
    own('impressions').filter((row) => mentions(scene, row.subject)).slice(0, 6);
  const relations = own('relations').filter((row) => row.subject !== source_id && bySource.has(row.subject)).slice(0, 8);
  if (!beliefs.length && !impressions.length && !relations.length && !corpus) return context;
  return { ...context, experience: {
    beliefs: beliefs.map((row) => ({ ...rowText(row), subject: row.subject })),
    impressions: impressions.map((row) => ({ ...rowText(row), subject: row.subject })),
    relations: relations.map((row) => ({ ...rowText(row), seat: bySource.get(row.subject) })),
    ...(corpus && { corpus }),
  } };
}

// Batch execution can advance a desk between steps. Fetch each immutable input
// once but select against the actual view each time a packet is made.
export async function turnContexts(store, world, seats, memories) {
  const places = new Map(seats.map(({ resident_id, seat }) => [resident_id, seat]));
  const topic = [world.config?.goal, world.config?.question, world.config?.setting, world.purpose, world.template].filter(Boolean).join('\n');
  const { inputs, bySource } = isStudy(world.id)
    ? await studyInputs(store, world, places, memories, topic)
    : { inputs: await liveInputs(store, memories), bySource: places };
  return (id, body) => project(inputs.get(id), bySource, topic, body);
}
