// An admin projection, restricted to recorded inputs and outcomes. No private text,
// memory contents, free-form answers, prompts, or connection identifiers are exported.
import { AeonError } from './errors.mjs';
import { rowsById } from './lookup.mjs';
import { readGiven } from './pieces.mjs';
import { MAX_SEATS } from '../templates/shape.mjs';

const rowKey = (world, round) => world + ':' + round;
const choiceTemplate = (template) => ['geo_eval', 'tool_choice'].includes(template);

async function observations(store, tasks, plan) {
  const seen = new Map();
  const view = choiceTemplate(plan.template);
  if (!view && !plan.corpus_id) return seen;
  const answered = tasks.filter((t) => t.status === 'done');
  // Resolve shared pieces in batches, so one round need not issue one query per seat.
  for (let i = 0; i < answered.length; i += MAX_SEATS) {
    const batch = answered.slice(i, i + MAX_SEATS);
    const given = batch.map(({ result }) => {
      const packet = result.given ?? result.packet;
      return { you: plan.corpus_id && packet?.you, view: view && packet?.view };
    });
    const packets = await readGiven(store, { result: { given } });
    for (const [index, packet] of packets.entries()) {
      const { corpus } = packet.you?.experience ?? {};
      seen.set(batch[index].id, {
        excerpts: corpus?.excerpts?.map((item) => item.id) ?? [],
        corpus_hash: corpus?.corpus_hash ?? null,
        options: packet.view?.options ?? [],
        peers: (packet.view?.recommendations ?? []).map(({ from, option }) => ({ from, option })),
      });
    }
  }
  return seen;
}

function baseRow(subject, task, observation) {
  const { seat, group, copy, world } = subject;
  return {
    world_id: world.id, group: group.name, exposed: group.exposed, seat: seat.seat, name: seat.name,
    resident_id: seat.resident_id, source_id: copy.source_id, snapshot_id: copy.snapshot_id, era: seat.era ?? null,
    task_id: task?.id ?? null, round: task?.round ?? 0, step: null,
    status: task?.status ?? world.status, forced: false, model: null, via: null, client: null,
    action: null, outcome: null, choice: null, choice_id: null, quantity: null, price: null, spent: 0,
    order: [], option_prices: [], position: null, citations: [], citation_type: null, citation_method: null,
    evidence: {
      source_hash: seat.source_hash ?? null, snapshot_hash: subject.snapshotHash,
      excerpts: observation?.excerpts ?? [], corpus_hash: observation?.corpus_hash ?? null,
      peers: observation?.peers ?? [],
    },
  };
}

function recordAction(row, event) {
  const { action, model, via, client, forced, together } = event.data;
  Object.assign(row, { model, client, via, action: action.kind, forced: Boolean(forced) });
  if (forced) row.status = 'skipped';
  Object.assign(row.evidence, { event_hash: event.hash, event_seq: event.seq, together: together ?? 1 });
}

function roundRow(row, decision, settlement, observed) {
  // Submitted blind decisions do not count and are not disclosed until settlement.
  if (!settlement || !decision) {
    if (decision) row.status = 'unsettled';
    return row;
  }
  recordAction(row, decision);
  row.evidence.settlement_hash = settlement.hash;
  const result = settlement.data.results[row.seat];
  row.outcome = result?.outcome ?? null;
  if (result?.fill) {
    row.spent = result.fill.paid;
    row.quantity = result.fill.quantity;
    row.price = row.spent / row.quantity;
  }
  const options = observed?.options ?? [];
  row.order = options.map((item) => item.id);
  row.option_prices = options.map((item) => item.price ?? null);
  const chosen = options.find((item) => item.id === result?.option);
  if (chosen) {
    row.choice = chosen.name;
    row.choice_id = chosen.id;
    row.price = chosen.price ?? null;
    row.position = row.order.indexOf(chosen.id) + 1;
  }
  const cited = options.find((item) => item.id === result?.citation);
  if (cited?.source) {
    row.citations.push(cited.source);
    row.citation_type = result.citation_type;
    row.citation_method = result.citation_method ?? 'field';
  }
  return row;
}

function shopRows(base, steps, catalog) {
  if (!steps.length) return [base];
  const orders = new Set();
  const quotes = new Map();
  const products = new Map(catalog.map((item) => [item.id, item]));
  const displays = new Map();
  let display = { order: [], option_prices: [] };
  return steps.map((event) => {
    const { step, action, observation, done, ahead } = event.data;
    const row = { ...base, evidence: { ...base.evidence, ahead: Boolean(ahead) }, step };
    recordAction(row, event);
    row.outcome = observation.ok ? done || 'ok' : observation.error;
    if (observation.offers) {
      display = { order: observation.offers.map((item) => item.id), option_prices: observation.offers.map((item) => item.total) };
      for (const offer of observation.offers) {
        products.set(offer.id, offer);
        displays.set(offer.id, display);
      }
    }
    if (action.kind === 'quote' && observation.ok) quotes.set(observation.quote_id, { ...observation, display: displays.get(observation.offer_id) });
    const quote = quotes.get(observation.quote_id);
    Object.assign(row, quote ? quote.display : display);
    if (quote) {
      row.quantity = quote.quantity;
      row.price = quote.total / quote.quantity;
      row.position = row.order.indexOf(quote.offer_id) + 1 || null;
    }
    // Idempotent retries repeat the same receipt. They do not spend anything.
    if (quote && observation.order_id && !orders.has(observation.order_id)) {
      orders.add(observation.order_id);
      row.choice_id = quote.offer_id;
      row.choice = products.get(quote.offer_id)?.vendor ?? quote.offer_id;
      row.spent = observation.total;
    }
    return row;
  });
}

function summaryOf(group, rows, finished) {
  const participants = group.residents.length;
  const byPerson = Map.groupBy(rows, (row) => row.resident_id);
  const complete = (turns) => finished.has(turns[0].world_id) && turns.every((row) => row.status === 'done');
  const completed = [...byPerson.values()].filter(complete).length;
  const counts = new Map();
  let citations = 0;
  let spent = 0;
  for (const row of rows) {
    if (row.choice) counts.set(row.choice, (counts.get(row.choice) ?? 0) + 1);
    citations += row.citations.length;
    spent += row.spent;
  }
  return { group: group.name, exposed: group.exposed, participants, completed, unfinished: participants - completed,
    choices: Object.fromEntries(counts), spent, citations };
}

function limitationsOf(plan, summary, rows) {
  const { groups, design } = plan;
  const original = new Set(groups[0].residents);
  const unmatched = groups.some(({ residents }) => residents.length !== original.size || residents.some((id) => !original.has(id)));
  const ai = rows.filter((row) => row.via === 'ai');
  return [
    design === 'mixed' && 'mixed_interaction',
    design === 'isolated' && unmatched && 'unmatched_sources',
    groups.every((group) => group.exposed === groups[0].exposed) && 'same_exposure',
    summary.some((group) => group.unfinished) && 'incomplete',
    rows.some((row) => row.forced) && 'forced',
    rows.some((row) => row.evidence.together > 1) && 'shared_context',
    rows.some((row) => row.exposed && row.status === 'done' && !row.evidence.excerpts.length) && 'missing_excerpts',
    rows.some((row) => row.via && row.via !== 'ai') && 'non_ai_connection',
    ai.some((row) => !row.model) && 'unreported_model',
    new Set(ai.map((row) => row.model).filter(Boolean)).size > 1 && 'mixed_models',
  ].filter(Boolean);
}

function subjectsOf(plan, events, copies, worlds, samples) {
  const groups = new Map(plan.groups.map((group) => [group.name, group]));
  const bySource = new Map(plan.groups.flatMap((group) => group.residents.map((id) => [id, group])));
  const births = new Map(events.filter((event) => event.kind === 'world_created').map((event) => [event.world_id, event.data]));
  const links = new Map(copies.map((copy) => [copy.resident_id, copy]));
  return plan.worlds.flatMap((stage) => {
    const world = worlds.get(stage.world_id);
    const { seats, settings } = births.get(stage.world_id);
    return seats.map((seat) => {
      const copy = links.get(seat.resident_id);
      const group = groups.get(stage.group) ?? bySource.get(copy.source_id);
      const snapshotHash = samples.get(copy.snapshot_id)?.fingerprint ?? null;
      return { seat, world, group, copy, snapshotHash, catalog: settings.config.catalog ?? [] };
    });
  });
}

function project(subjects, tasks, events, seen) {
  const turns = Map.groupBy(tasks, (task) => task.resident_id);
  const actions = Map.groupBy(events.filter((event) => event.data.task_id), (event) => event.data.task_id);
  const settlements = new Map(events.filter((event) => event.kind === 'round_settled').map((event) => [rowKey(event.world_id, event.round), event]));
  return subjects.flatMap((subject) => {
    const work = turns.get(subject.copy.resident_id);
    if (!work) return [baseRow(subject)];
    return work.flatMap((task) => {
      const supplied = seen.get(task.id);
      const row = baseRow(subject, task, supplied);
      const recorded = actions.get(task.id) ?? [];
      if (subject.world.template === 'procurement') return shopRows(row, recorded, subject.catalog);
      return roundRow(row, recorded[0], settlements.get(rowKey(task.world_id, task.round)), supplied);
    });
  });
}

export async function experimentReport({ store }, id) {
  const record = await store.get('experiments', { id });
  if (!record) throw new AeonError('not_found', { zh: '實驗', en: 'experiment' });
  const { value: plan, created_at } = record;
  const ids = { in: plan.worlds.map((stage) => stage.world_id) };
  const kinds = ['world_created', 'decision', 'step', 'round_settled'];
  // Read all mutable rows in the same database snapshot. Pieces are immutable.
  const [scenes, copies, tasks, events] = await store.readAll([
    { table: 'worlds', where: { id: ids }, columns: ['id', 'template', 'round', 'status'] },
    { table: 'research_copies', where: { world_id: ids } },
    { table: 'tasks', where: { world_id: ids, kind: 'turn' }, columns: ['id', 'resident_id', 'world_id', 'round', 'status', 'result'] },
    { table: 'events', where: { world_id: ids, kind: { in: kinds } }, columns: ['world_id', 'kind', 'round', 'seq', 'hash', 'data'] },
  ]);
  const worlds = new Map(scenes.map((world) => [world.id, world]));
  if (worlds.size !== plan.worlds.length) throw new AeonError('data_moved_on');
  const samples = await rowsById(store, 'snapshots', copies.map((copy) => copy.snapshot_id), ['id', 'fingerprint']);
  const subjects = subjectsOf(plan, events, copies, worlds, samples);
  const rows = project(subjects, tasks, events, await observations(store, tasks, plan));
  const finished = new Set(scenes.filter((world) => world.round >= plan.max_rounds &&
    ['limit_reached', 'finished'].includes(world.status)).map((world) => world.id));
  const byGroup = Map.groupBy(rows, (row) => row.group);
  const summary = plan.groups.map((group) => summaryOf(group, byGroup.get(group.name) ?? [], finished));
  const stages = plan.worlds.map((stage) => ({ ...stage, status: worlds.get(stage.world_id).status }));
  return { experiment: { id, created_at, ...plan, worlds: stages }, summary, rows, limitations: limitationsOf(plan, summary, rows) };
}

const COLUMNS = ['experiment_id', 'design', 'template', 'seed', 'corpus_hash', 'limitations', 'world_id', 'group', 'exposed',
  'source_id', 'snapshot_id', 'era', 'resident_id', 'seat', 'name', 'task_id', 'round', 'step', 'status', 'forced',
  'model', 'client', 'via', 'action', 'outcome', 'choice_id', 'choice', 'quantity', 'price', 'spent',
  'order', 'option_prices', 'position', 'citations', 'citation_type', 'citation_method', 'evidence'];

function cell(value) {
  const text = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const guard = /^\s*[=+@＝＋＠－-]/u.test(text) ? "'" : '';
  return '"' + guard + text.replaceAll('"', '""') + '"';
}

export function experimentCsv({ experiment, rows, limitations }) {
  const { id, design, template, seed, corpus_hash } = experiment;
  const lines = rows.map((row) => {
    const data = { experiment_id: id, design, template, seed, corpus_hash, limitations, ...row };
    return COLUMNS.map((column) => cell(data[column])).join(',');
  });
  return [COLUMNS.join(','), ...lines, ''].join('\r\n');
}
