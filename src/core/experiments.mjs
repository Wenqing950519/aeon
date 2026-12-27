// Admin-only study plans. Draft all arms and take their samples in one transaction.
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { assignmentOf } from './experiment-shape.mjs';
import { onlyFields, readInteger, readObject } from './input.mjs';
import { rowsById } from './lookup.mjs';
import { newId, newSeed, seededRng } from './random.mjs';
import { ADMIN } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';
import { draftWorld } from './worlds.mjs';
import { templateById } from '../templates/index.mjs';

export { experimentReport, experimentCsv } from './experiment-report.mjs';

const FIELDS = ['name', 'template', 'design', 'groups', 'seed', 'corpus_id', 'snapshots',
  'config', 'purpose', 'guidelines', 'max_rounds', 'parallelism'];

function stagesOf({ groups, design, template, seed }) {
  if (design === 'mixed') {
    const ids = groups.flatMap((g) => g.residents);
    return [{ group: null, residents: seededRng(seed + ':seats').shuffle(ids) }];
  }
  const size = templateById(template).meta.seats.max;
  return groups.flatMap(({ name, residents }) => {
    const stages = [];
    for (let start = 0; start < residents.length; start += size) {
      stages.push({ group: name, residents: residents.slice(start, start + size) });
    }
    return stages;
  });
}

const forResidents = (map, ids) => Object.fromEntries(ids.filter((id) => Object.hasOwn(map, id)).map((id) => [id, map[id]]));

function worldInput(input, plan) {
  const all = new Set(plan.groups.flatMap((g) => g.residents));
  const onlyParticipants = (map) => {
    if (Object.keys(map).some((id) => !all.has(id))) {
      throw new AeonError('invalid_input', { field: 'residents', zh: '只能設定參加實驗的居民。', en: 'unknown participant' });
    }
  };
  const selected = readObject(input, 'snapshots', {});
  onlyParticipants(selected);
  const config = { ...readObject(input, 'config', {}) };
  if (['tool_choice', 'geo_eval'].includes(plan.template)) config.discussion = plan.design === 'mixed' ? 1 : 0;
  const roles = plan.template === 'freeform' ? readObject(config, 'roles', {}) : null;
  if (roles) onlyParticipants(roles);
  const exposure = new Set(plan.groups.filter((g) => g.exposed).flatMap((g) => g.residents));
  const arms = new Map(plan.groups.map((g) => [g.name, g]));
  const { purpose, guidelines, max_rounds, parallelism } = input;
  return ({ residents, group }, label) => {
    // The same source can be exposed in one isolated arm and unexposed in the other.
    const arm = arms.get(group);
    const exposed = residents.filter((id) => arm ? arm.exposed : exposure.has(id));
    const research = { condition: 'full', learning: false, snapshots: forResidents(selected, residents),
      exposed, ...(plan.corpus_id ? { corpus_id: plan.corpus_id } : {}) };
    return {
      name: plan.name + ' · ' + label, template: plan.template, seed: plan.seed,
      config: roles ? { ...config, roles: forResidents(roles, residents) } : config,
      purpose, guidelines, max_rounds, parallelism, residents, research, freeze_memory: true,
    };
  };
}

async function pinCorpus(tx, id) {
  if (!id) return null;
  const corpus = await tx.store.get('corpora', { id });
  if (!corpus) throw new AeonError('not_found', { zh: '固定教材', en: 'corpus' });
  tx.require('corpora', { id, corpus_hash: corpus.corpus_hash });
  return corpus.corpus_hash;
}

const describe = ({ id, created_at, value }, status) => ({
  id, created_at, ...value, worlds: value.worlds.map((w) => ({ ...w, status: status(w.world_id) })),
});

export async function createExperiment(ctx, input) {
  onlyFields(input, FIELDS);
  const seed = readInteger(input, 'seed', { min: 1, max: 2 ** 31, fallback: newSeed(ctx) });
  const plan = { ...assignmentOf(input), seed };
  const makeInput = worldInput(input, plan);
  return transact(ctx, async (tx) => {
    const id = newId(ctx, 'exp');
    const corpus_hash = await pinCorpus(tx, plan.corpus_id);
    const worlds = [];
    // Blind labels are independent of the simulation seed. Deliberately preserve matched
    // seat order in isolated arms so equal seeds produce equal option order for a pair.
    const stages = seededRng(id).shuffle(stagesOf(plan));
    const value = { ...plan, corpus_hash, worlds };
    for (const stage of stages) {
      const { world } = await draftWorld(tx, makeInput(stage, worlds.length + 1));
      value.purpose = world.purpose;
      value.max_rounds = world.limits.max_rounds;
      worlds.push({ world_id: world.id, name: world.name, group: stage.group, participants: stage.residents.length });
    }
    const row = { id, value, created_at: tx.at };
    tx.insert('experiments', row);
    tx.event(AEON_LOG, { kind: 'experiment_created', actor: ADMIN, data: { experiment_id: id, hash: await hashOf(row) } });
    return { experiment: describe(row, () => 'draft') };
  });
}

export async function listExperiments(ctx) {
  const rows = await ctx.store.list('experiments', { order: '-created_at' });
  const ids = rows.flatMap(({ value }) => value.worlds.map((w) => w.world_id));
  const worlds = await rowsById(ctx.store, 'worlds', ids, ['id', 'status']);
  return { experiments: rows.map((row) => describe(row, (id) => worlds.get(id)?.status ?? 'missing')) };
}
