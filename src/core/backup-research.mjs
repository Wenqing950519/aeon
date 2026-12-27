// Every entry on a resident's ledgers comes from an approved lesson. A sample
// can refer to old entries, never to a different resident or collection.
import { ensure, SAYS } from './backup-says.mjs';
import { hashOf, sameValue } from './canonical.mjs';
import { verifyExperiment } from './experiment-shape.mjs';
import { isObject } from './input.mjs';
import { verifyLedgerOps, verifyLedgerRow } from './ledgers.mjs';
import { rowsById } from './lookup.mjs';

const valid = (condition) => ensure(condition, SAYS.lives);
const LEDGERS = { beliefs: 'resident_beliefs', impressions: 'entity_impressions', relations: 'social_relations' };

export function countEntries(lessons, tally) {
  for (const lesson of lessons) {
    if (!Object.hasOwn(lesson.source, 'ops')) continue;
    valid(verifyLedgerOps(lesson));
    if (lesson.status === 'approved') tally.entries += lesson.source.ops.length;
  }
}

const checkEntries = (table) => async ({ next, rows, tally }) => {
  const lessons = await rowsById(next, 'lessons', rows.map((row) => row.id));
  for (const row of rows) valid(lessons.has(row.id) && verifyLedgerRow(table, row, lessons.get(row.id)));
  if (table === LEDGERS.relations) {
    const people = await rowsById(next, 'residents', rows.map((row) => row.subject), ['id']);
    valid(rows.every((row) => people.has(row.subject)));
  }
  tally.entries -= rows.length;
};

async function checkReferences(next, records) {
  const ids = records.map((row) => row.corpus_id);
  const corpora = await rowsById(next, 'corpora', ids, ['id', 'corpus_hash']);
  for (const { corpus_id, corpus_hash } of records) {
    if (corpus_id === undefined && corpus_hash === undefined) continue;
    valid(corpora.has(corpus_id) && corpora.get(corpus_id).corpus_hash === corpus_hash);
  }
}

async function checkFrozenEntries(next, samples, group, table) {
  const rows = samples.flatMap(({ resident_id, life: { ledgers } }) => {
    const entries = ledgers[group];
    valid(Array.isArray(entries) && entries.every((row) => row.resident_id === resident_id));
    valid(new Set(entries.map((row) => row.subject)).size === entries.length);
    return entries;
  });
  const history = await rowsById(next, table, rows.map((row) => row.id));
  for (const row of rows) valid(sameValue(history.get(row.id), row));
}

export async function checkSampleSources(next, samples) {
  await checkReferences(next, samples.map(({ life }) => life));
  const frozen = samples.filter(({ life }) => 'ledgers' in life);
  if (!frozen.length) return;
  for (const { life: { ledgers } } of frozen) valid(isObject(ledgers) && Object.keys(ledgers).length === Object.keys(LEDGERS).length);
  for (const [group, table] of Object.entries(LEDGERS)) await checkFrozenEntries(next, frozen, group, table);
}

// No audience means a pre-existing sample may supply material. An explicitly
// empty audience records a control arm, even when there is no shared corpus.
export async function checkAudiences(next, created) {
  await checkReferences(next, created.map(({ settings }) => settings.research));
  for (const { seats, settings: { research } } of created) {
    const { exposed, condition, corpus_id } = research;
    if (exposed === undefined && !corpus_id) continue;
    valid(Array.isArray(exposed) && new Set(exposed).size === exposed.length);
    valid(!exposed.length || (corpus_id && condition !== 'baseline'));
    valid(exposed.every((seat) => seats.some((row) => row.seat === seat)));
  }
}

function intendedGroups({ design, groups }) {
  if (design === 'mixed') return new Map([[null, new Map(groups.flatMap((g) => g.residents.map((id) => [id, g.exposed])))]]);
  return new Map(groups.map((g) => [g.name, new Map(g.residents.map((id) => [id, g.exposed]))]));
}

// Check assignments against the original creation records. A subsequent
// change in round limits or the progress of a world cannot change assignment.
function checkAssignments(plan, starts, sources) {
  const groups = intendedGroups(plan);
  for (const { world_id, group, name, participants } of plan.worlds) {
    const { settings, seats, limits } = starts.get(world_id);
    const { research } = settings;
    valid(settings.template === plan.template && settings.seed === plan.seed && settings.name === name);
    valid(settings.freeze_memory && !research.learning && research.condition === 'full' && limits.max_rounds === plan.max_rounds);
    valid((research.corpus_id ?? null) === plan.corpus_id && (research.corpus_hash ?? null) === plan.corpus_hash);
    valid(seats.length === participants && Array.isArray(research.exposed));
    const pending = groups.get(group);
    for (const { seat, resident_id } of seats) {
      const source = sources.get(resident_id);
      valid(pending.get(source) === research.exposed.includes(seat) && pending.delete(source));
    }
  }
  for (const pending of groups.values()) valid(pending.size === 0);
}

async function checkExperiments({ next, rows }) {
  valid(rows.every(verifyExperiment));
  const ids = rows.flatMap(({ value }) => value.worlds.map(({ world_id }) => world_id));
  const [worlds, events, copies] = await Promise.all([
    rowsById(next, 'worlds', ids, ['id']),
    next.list('events', { where: { world_id: { in: ids }, seq: 1 }, columns: ['world_id', 'data'] }),
    next.list('research_copies', { where: { world_id: { in: ids } }, columns: ['resident_id', 'source_id'] }),
  ]);
  valid(ids.every((id) => worlds.has(id)) && worlds.size === ids.length);
  const starts = new Map(events.map(({ world_id, data }) => [world_id, data]));
  const sources = new Map(copies.map(({ resident_id, source_id }) => [resident_id, source_id]));
  for (const { value } of rows) checkAssignments(value, starts, sources);
}

export async function followExperiments(next, tally, events) {
  const saved = events.filter(({ kind }) => kind === 'experiment_created');
  const plans = await rowsById(next, 'experiments', saved.map(({ data }) => data.experiment_id));
  for (const { data, at } of saved) {
    const plan = plans.get(data.experiment_id);
    valid(plan && plan.created_at === at && data.hash === await hashOf(plan));
  }
  tally.experiments += saved.length;
}

export const RESEARCH_CHECKS = {
  ...Object.fromEntries(Object.values(LEDGERS).map((table) => [table, checkEntries(table)])),
  experiments: checkExperiments,
};
