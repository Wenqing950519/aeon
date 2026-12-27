// Sample once, reuse the immutable input for matched worlds. A copy participates in the
// existing world, lesson and memory machinery under a fresh identity, even on a later approval.
import { hashOf, sameValue } from './canonical.mjs';
import { POLICY } from './district.mjs';
import { AeonError } from './errors.mjs';
import { sourceKind } from './eras.mjs';
import { isCopy, pinLoaded, pinPerson, profileOf, profileVersion, requireOriginal } from './identity.mjs';
import { onlyFields, readFlag, readList, readObject, readOption, readText } from './input.mjs';
import { ledgerSnapshot, ledgerSnapshots } from './ledgers.mjs';
import { recentLife, recentLives } from './life-state.mjs';
import { rowsById } from './lookup.mjs';
import { addVersion, currentMemories } from './memory.mjs';
import { newId } from './random.mjs';
import { importedPreferences } from './residents.mjs';
import { ADMIN } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

export const CONDITIONS = ['full', 'no_preferences', 'baseline'];

async function frozenCorpus(tx, input) {
  if (input.corpus_id === undefined) return {};
  const id = readText(input, 'corpus_id', { max: 40 });
  const row = await tx.store.get('corpora', { id });
  if (!row) throw new AeonError('snapshot_changed');
  tx.require('corpora', { id, corpus_hash: row.corpus_hash });
  return { corpus_id: id, corpus_hash: row.corpus_hash };
}

// A world records seat labels. A participant never needs to learn which source
// identities were copied or which other seats have an assigned reading.
function assignment(research, seats, corpus, condition) {
  if (!corpus.corpus_id && research.exposed === undefined) return {};
  const audience = research.exposed === undefined ? seats.map((seat) => seat.resident_id)
    : readList(research, 'exposed', { max: seats.length });
  const selected = new Set(audience);
  const exposed = seats.filter((seat) => selected.has(seat.resident_id)).map((seat) => seat.seat);
  if (exposed.length !== audience.length || (!corpus.corpus_id && audience.length)) {
    throw new AeonError('invalid_input', { field: 'exposed', zh: '請指定固定讀物，並選擇不重複的同場居民。', en: 'choose a corpus and distinct participants' });
  }
  return { ...corpus, exposed: condition === 'baseline' ? [] : exposed };
}

async function requireCurrent(person, revision, expected) {
  if ((expected.revision !== undefined && expected.revision !== revision)
    || (expected.profile_version !== undefined && expected.profile_version !== await profileVersion(person))
    || (expected.memory_version && expected.memory_version !== person.head_version)) throw new AeonError('snapshot_changed');
}

async function takeSample(tx, person, row, { evidence, ledgers, corpus }, expected = {}) {
  const { id } = person;
  if (row) tx.require('lives', { resident_id: id, stamp: row.stamp });
  else tx.require('lives', { resident_id: id }, 0);
  const revision = row?.revision ?? 0;
  await requireCurrent(person, revision, expected);
  const { completed = 0, open_question = '', web_question = '', preferences = [], next_options = [],
    wake_at = null, pending_id = null, last_active_at = null } = row ?? {};
  const life = { revision, rule: POLICY, completed, open_question, web_question, preferences, next_options,
    evidence, wake_at, pending_id, last_active_at, ...corpus };
  if (ledgers && Object.values(ledgers).some((entries) => entries.length)) life.ledgers = ledgers;
  const data = {
    id: newId(tx.ctx, 'sample'), resident_id: id, profile: profileOf(person),
    memory_version: person.head_version, life, created_at: tx.at,
  };
  const snapshot = { ...data, fingerprint: await hashOf(data) };
  tx.insert('snapshots', snapshot);
  tx.event(AEON_LOG, { kind: 'research_sampled', actor: ADMIN, data: { source_id: id, snapshot_id: data.id, name: person.name, revision, fingerprint: snapshot.fingerprint } });
  return snapshot;
}

export async function sampleResident(ctx, id, input) {
  onlyFields(input, ['revision', 'memory_version', 'profile_version', 'corpus_id']);
  requireOriginal(id);
  return { snapshot: await transact(ctx, async (tx) => {
    const person = await pinPerson(tx, id);
    const row = await tx.store.get('lives', { resident_id: id });
    const [evidence, ledgers, corpus] = await Promise.all([
      recentLife(tx.store, row), ledgerSnapshot(tx.store, id), frozenCorpus(tx, input),
    ]);
    return takeSample(tx, person, row, { evidence, ledgers, corpus }, input);
  }) };
}

async function selectedSamples(tx, selection) {
  const ids = Object.keys(selection).map((source) => readText(selection, source, { max: 40 }));
  if (!ids.length) return new Map();
  const saved = await tx.store.list('snapshots', { where: { id: { in: ids } } });
  if (saved.length !== ids.length) throw new AeonError('snapshot_changed');
  const samples = new Map();
  for (const row of saved) {
    const { resident_id, id, fingerprint } = row;
    if (selection[resident_id] !== id) throw new AeonError('snapshot_changed');
    tx.require('snapshots', { resident_id, id, fingerprint });
    samples.set(resident_id, row);
  }
  return samples;
}

async function sampleRoster(tx, people, selection, corpus) {
  const samples = await selectedSamples(tx, selection);
  // A matched pair drafted in this transaction shares one immutable sample,
  // even though the first draft's inserts are not yet visible to the second.
  tx.samples ??= new Map();
  if (!tx.samples.has(corpus.corpus_id)) tx.samples.set(corpus.corpus_id, new Map());
  const taken = tx.samples.get(corpus.corpus_id);
  for (const id of people.keys()) if (!samples.has(id) && taken.has(id)) samples.set(id, taken.get(id));
  const current = [...people.keys()].filter((id) => !samples.has(id));
  if (!current.length) return samples;
  const rows = await tx.store.list('lives', { where: { resident_id: { in: current } },
    columns: ['resident_id', 'stamp', 'revision', 'completed', 'open_question', 'web_question', 'preferences',
      'next_options', 'wake_at', 'pending_id', 'last_active_at'] });
  const lives = new Map(rows.map((row) => [row.resident_id, row]));
  const [evidence, ledgers] = await Promise.all([recentLives(tx.store, rows), ledgerSnapshots(tx.store, current)]);
  for (const id of current) {
    const person = pinLoaded(tx, people.get(id));
    const data = { evidence: evidence.get(id) ?? [], ledgers: ledgers.get(id), corpus };
    const sample = await takeSample(tx, person, lives.get(id), data);
    taken.set(id, sample);
    samples.set(id, sample);
  }
  return samples;
}

const isImpression = (item) => item.source?.ops?.some((op) => op.kind === 'impression');

async function branch(tx, worldId, original, settings, { sample, items: brought }) {
  const resident = {
    id: newId(tx.ctx, 'copy'), ...sample.profile, status: 'active', demo: false, created_at: tx.at, updated_at: tx.at,
  };
  const items = brought.map(({ text, kind, importance, source }) => ({
    id: newId(tx.ctx, 'mem'), text, kind, importance, source: { via: 'sample', ...(source?.ops && { ledger: true }) }, added: sample.created_at,
  }));
  const version = await addVersion(tx, resident, { reason: 'initial', items });
  resident.head_version = version.id;
  const link = {
    resident_id: resident.id, source_id: original.resident_id, world_id: worldId, snapshot_id: sample.id, ...settings,
  };
  const origin = sourceKind(original.resident_id) === 'living' ? {} :
    { era: sample.name, source_hash: await hashOf({ source_id: original.resident_id, profile: sample.profile }) };
  const seat = { seat: original.seat, resident_id: resident.id, name: resident.name, sample: sample.id, sampled_at: sample.created_at ?? tx.at, ...origin };
  return { resident, link, seat };
}

export async function studySeats(tx, worldId, { seats, sources, people }, input, comparison) {
  const research = readObject(input, 'research', {});
  onlyFields(research, ['snapshots', 'condition', 'learning', 'corpus_id', 'exposed']);
  const selection = readObject(research, 'snapshots', {});
  onlyFields(selection, [...people.keys()]);
  const settings = { condition: readOption(research, 'condition', CONDITIONS, 'full'), learning: readFlag(research, 'learning') };
  if (comparison) settings.comparison_id = comparison;
  const corpus = await frozenCorpus(tx, research);
  const reading = assignment(research, seats, corpus, settings.condition);
  const samples = await sampleRoster(tx, people, selection, corpus);
  const heads = [...samples.values()].map(({ memory_version }) => ({ head_version: memory_version }));
  const memories = settings.condition !== 'baseline' && heads.length ? await currentMemories(tx.store, heads) : new Map();
  const left = settings.condition === 'no_preferences' && heads.length ? await importedPreferences(tx.store, [...samples.keys()]) : new Map();
  const copies = [];
  for (const seat of seats) {
    const id = seat.resident_id;
    const sample = samples.get(id) ?? sources.get(id);
    const memory = memories.get(id);
    if (samples.has(id) && settings.condition !== 'baseline' && memory?.id !== sample.memory_version) throw new AeonError('snapshot_changed');
    const items = (memory?.items ?? []).filter((item) => !left.get(id)?.has(item.id)
      && (settings.condition !== 'no_preferences' || !isImpression(item)));
    copies.push(await branch(tx, worldId, seat, settings, { sample, items }));
  }
  // Keep the series of memory versions, residents and links together so D1 can
  // use multi-row writes without changing the order of any table's contents.
  for (const { resident } of copies) tx.insert('residents', resident);
  for (const { link } of copies) tx.insert('research_copies', link);
  return { seats: copies.map((copy) => copy.seat), settings: { ...settings, ...reading } };
}

export async function researchContext(store, id) {
  if (!isCopy(id)) return {};
  const copy = await store.get('research_copies', { resident_id: id });
  const sample = sourceKind(copy.source_id) === 'living' ? await store.get('snapshots', { id: copy.snapshot_id }) : null;
  return copyContext(copy, sample?.life);
}

function lifeFor(condition, life) {
  if (condition === 'baseline') return undefined;
  const { preferences, open_question, web_question, next_options, evidence, rule } = life;
  return { preferences: condition === 'full' ? preferences : [], open_question, web_question, next_options, evidence, rule };
}

export function copyContext(copy, life) {
  const recent = sourceKind(copy.source_id) === 'living' && lifeFor(copy.condition, life);
  return { learning: copy.learning, ...(recent && { life: recent }) };
}

// Match actual recorded moves, including unsuccessful and forced ones. A replayed
// shop receipt is still a step but does not count as another order.
function observed(steps) {
  if (!steps.length) return null;
  const orders = new Map();
  for (const { data: { observation } } of steps) {
    if (observation.order_id) orders.set(observation.order_id, observation.total);
  }
  return {
    first: steps[0].data.action.kind, steps: steps.length,
    orders: orders.size, spent: [...orders.values()].reduce((sum, amount) => sum + amount, 0),
    refusals: steps.filter(({ data }) => !data.observation.ok).length,
    ended: steps.at(-1).data.done, forced: steps.some(({ data }) => data.forced),
  };
}

async function comparisons(store, copies) {
  const ids = copies.filter((copy) => copy.comparison_id).map((copy) => copy.world_id);
  if (!ids.length) return new Map();
  const steps = await store.list('events', {
    where: { world_id: { in: ids }, kind: 'step' }, columns: ['world_id', 'data'], order: 'seq',
  });
  return Map.groupBy(steps, (entry) => entry.world_id);
}

// A final task label cannot establish that earlier steps used the same tools.
// Project only the recorded process and outcomes. Free text and private material
// such as goals, notes, questions, lesson contents and credentials never belong here.
function stepSummary({ data }) {
  const { step, via, model, client, forced, action, observation } = data;
  return { step, action: action.kind, ok: observation.ok, via, model, client, forced: Boolean(forced) };
}

const hasMore = ({ evidence, next_options: next, open_question: open, web_question: web }) => Boolean(evidence.length || next.length || open || web);

// Compare the life fields sent to the AI. Empty life fields still add a section to the copied text.
function comparisonNotes({ memories, life }, kept) {
  const reduced = lifeFor('no_preferences', life);
  const baseline = lifeFor('baseline', life);
  const impressions = life.ledgers?.impressions?.length;
  const evidence = life.corpus_id || life.ledgers?.beliefs?.length || life.ledgers?.relations?.length;
  return {
    same: [
      !impressions && kept === memories && sameValue(lifeFor('full', life), reduced) && 'same_without_preferences',
      !kept && sameValue(reduced, baseline) && 'same_as_baseline',
    ].filter(Boolean),
    empty_life_only: !kept && !evidence && Boolean(reduced) && !baseline && !hasMore(reduced),
  };
}

// What makes the three groups of a comparison differ in the first place. `chosen` were worked out from the resident's own
// choices, `imported` came with a list. Groups that would be given the same text are named in `same`.
async function contentsOf(store, id, versions, snapshots) {
  const preferences = (await importedPreferences(store, [id])).get(id);
  return new Map(snapshots.map(({ id: sample, memory_version: version, life }) => {
    const { items } = versions.get(version);
    const imported = items.filter((item) => preferences.has(item.id)).length;
    const impressions = items.filter(isImpression).length;
    const { same, empty_life_only } = comparisonNotes({ memories: items.length, life }, items.length - imported - impressions);
    return [sample, { memories: items.length, chosen: life.preferences.length, imported,
      ...(impressions && { impressions }), same, ...(empty_life_only && { empty_life_only }) }];
  }));
}

function limitationsOf(rows, completed) {
  const moves = rows.flatMap((row) => row.steps);
  const ai = moves.filter((move) => move.via === 'ai');
  const varied = (field) => new Set(ai.map((move) => move[field]).filter(Boolean)).size > 1;
  return [
    completed !== 3 && 'incomplete',
    moves.some((m) => m.forced) && 'forced',
    moves.length !== ai.length && 'non_ai',
    ai.some((m) => !m.model || !m.client) && 'unreported',
    varied('client') && 'mixed_clients', varied('model') && 'mixed_models',
  ].filter(Boolean);
}

function reportOf(group, { worlds, recorded, sample }) {
  const [{ comparison_id, snapshot_id, world }] = group;
  const { budget, max_steps, price_uplift } = worlds.get(world.id).config;
  const controls = { seed: world.seed, budget, max_steps, price_uplift };
  const rows = group.map((item) => ({
    condition: item.condition, world_id: item.world.id, status: item.world.status,
    observation: item.observation, steps: (recorded.get(item.world.id) ?? []).map(stepSummary),
  })).sort((a, b) => CONDITIONS.indexOf(a.condition) - CONDITIONS.indexOf(b.condition));
  const completed = rows.filter((row) => row.observation?.ended && !row.observation.forced).length;
  // Comparisons from before imported preferences were taken out as well still have them.
  const { memories, chosen, imported, impressions = 0 } = sample;
  const kept = group.find((item) => item.condition === 'no_preferences').memory_count;
  const left = kept - (memories - imported - impressions);
  const { same, empty_life_only } = comparisonNotes(sample, kept);
  const limitations = [
    ...same, ...(empty_life_only ? ['empty_life_only'] : []),
    ...(left ? ['imported_left'] : []), ...limitationsOf(rows, completed),
  ];
  const removed = { chosen, imported: imported - left, ...(impressions && { impressions }) };
  return { format: 'aeon-comparison-1', comparison_id, snapshot_id, controls, removed, completed, limitations, rows };
}

export async function samplesOf({ store }, id) {
  requireOriginal(id);
  const [saved, copies] = await Promise.all([
    store.list('snapshots', { where: { resident_id: id }, order: '-rowid' }),
    store.list('research_copies', { where: { source_id: id }, order: '-rowid' }),
  ]);
  const versions = await rowsById(store, 'memory_versions', saved.map((sample) => sample.memory_version), ['id', 'seq', 'items']);
  const contents = saved.length ? await contentsOf(store, id, versions, saved) : new Map();
  const memoryOf = ({ seq, items }) => ({ number: seq, texts: items.map(({ text }) => text) });
  const snapshots = saved.map((sample) => ({ ...sample, memory: memoryOf(versions.get(sample.memory_version)), contents: contents.get(sample.id) }));
  if (!copies.length) return { snapshots, branches: [], reports: [] };
  const ids = copies.map((copy) => copy.resident_id);
  const [people, worlds, tasks, lessons, recorded] = await Promise.all([
    store.list('residents', { where: { id: { in: ids } } }),
    store.list('worlds', { where: { id: { in: copies.map((c) => c.world_id) } }, columns: ['id', 'name', 'status', 'seed', 'template', 'config'] }),
    store.list('tasks', { where: { resident_id: { in: ids } }, columns: ['resident_id', 'status', 'kind', 'done_via', 'done_model'] }),
    store.list('lessons', { where: { resident_id: { in: ids } }, columns: ['resident_id', 'status'] }),
    comparisons(store, copies),
  ]);
  const heads = await currentMemories(store, people);
  const byWorld = new Map(worlds.map((world) => [world.id, world]));
  const turns = Map.groupBy(tasks.filter((row) => row.kind === 'turn'), (row) => row.resident_id);
  const pending = Map.groupBy(lessons.filter((row) => row.status === 'pending'), (row) => row.resident_id);
  const branches = copies.map((copy) => {
    const memory = heads.get(copy.resident_id);
    const own = turns.get(copy.resident_id) ?? [];
    const { config, ...world } = byWorld.get(copy.world_id);
    const moves = recorded.get(copy.world_id) ?? [];
    const models = moves.length ? moves.map(({ data }) => data.model) : own.map((task) => task.done_model);
    return {
      ...copy, world, memory_count: memory.items.length, memory_seq: memory.seq,
      decisions: own.filter((task) => task.status === 'done').length, turns: own.length,
      models: [...new Set(models.filter(Boolean))],
      ...(copy.comparison_id && { observation: observed(moves), channels: [...new Set(moves.map(({ data }) => data.via))] }),
      pending: pending.get(copy.resident_id)?.length ?? 0,
    };
  });
  const groups = Map.groupBy(branches.filter((item) => item.comparison_id), (item) => item.comparison_id);
  const lives = new Map(saved.map(({ id: sample, life }) => [sample, life]));
  const reports = Array.from(groups.values(), (group) => {
    const [{ snapshot_id: sample }] = group;
    return reportOf(group, { worlds: byWorld, recorded, sample: { ...contents.get(sample), life: lives.get(sample) } });
  });
  return { snapshots, branches, reports };
}
