// Record files: one world's complete activity log in a form anyone can check later.
import { hashOf, sameValue } from './canonical.mjs';
import { rngFor } from './engine.mjs';
import { mustFind } from './errors.mjs';
import { isObject } from './input.mjs';
import { GENESIS, eventHash } from './tx.mjs';
import { templateById } from '../templates/index.mjs';
import { isSeatName } from '../templates/shape.mjs';

const FORMAT = 'aeon-record-1';

const STATUS_AFTER = { world_created: 'draft', world_started: 'running', world_paused: 'paused', world_resumed: 'running', limit_reached: 'limit_reached', world_finished: 'finished' };

const isDecision = ({ kind }) => kind === 'decision' || kind === 'step';

// Everything in the file besides the events is derived from them, so it cannot drift from them.
function summarise(events) {
  const { data: created } = events[0];
  const versions = new Map(created.seats.map(({ seat }) => [seat, new Map()]));
  for (const { data } of events.filter(isDecision)) versions.get(data.seat).set(data.memory_version, data.memory_hash);
  return {
    world_id: events[0].world_id,
    settings: created.settings,
    limits: events.findLast(({ data }) => data.limits).data.limits,
    status: STATUS_AFTER[events.findLast(({ kind }) => Object.hasOwn(STATUS_AFTER, kind)).kind],
    round: Math.max(...events.map((event) => event.round)),
    residents: created.seats.map((entry) => ({ ...entry, memory_used: [...versions.get(entry.seat)].map(([id, hash]) => ({ id, hash })) })),
    head_hash: events.at(-1).hash,
  };
}

export async function exportRecord(ctx, id) {
  const world = mustFind(await ctx.store.get('worlds', { id }), 'world');
  const events = await ctx.store.list('events', { where: { world_id: id }, order: 'seq' });
  return { format: FORMAT, exported_at: new Date(ctx.now()).toISOString(), ...summarise(events), final_state_hash: await hashOf(world.state), events };
}

// The first event that does not fit the chain, or null.
export async function brokenEvent(events) {
  let previous = { seq: 0, hash: GENESIS };
  for (const event of events) {
    const linked = event.seq === previous.seq + 1 && event.prev_hash === previous.hash && event.world_id === events[0].world_id;
    if (!linked || event.hash !== await eventHash(event)) return event;
    previous = event;
  }
  return null;
}

// Rounds and residents are used to look things up, so an uploaded file may only name real ones.
function requirePlainNames(events) {
  const seats = new Set(events[0].data.seats.map(({ seat }) => seat));
  if (seats.size !== events[0].data.seats.length || ![...seats].every(isSeatName)) throw new Error('invalid list of residents');
  for (const event of events) {
    const { seq, round, data: { seat } } = event;
    if (!Number.isSafeInteger(round) || round < 0) throw new Error(`invalid round in event ${seq}`);
    if (seat == null ? isDecision(event) : !seats.has(seat)) throw new Error(`unknown resident in event ${seq}`);
  }
}

const REPLAY = {
  round_opened: (state, event, template) => (event.data.woken ? template.wake(state).state : state),
  step: (state, { data }, template, seed) => template.step(state, data.seat, data.action, rngFor(seed, `step:${data.seat}:${data.step}`)).state,
  round_settled: (state, event, template, seed, decisions) => template.settle(state, decisions, rngFor(seed, `round:${event.round}`)).state,
};

// An action was legal when it was recorded, so one that is not can only come from a made-up file.
function requireLegal(template, state, { seq, data: { seat, action } }) {
  if (template.check(state, seat, action)) throw new Error(`illegal action in event ${seq}`);
}

// Runs the world again from its seed and decisions. Returns the first event whose result differs.
async function replay({ settings: { template: id, config, seed }, seats }, events) {
  const template = templateById(id);
  let state = template.init({ config, seats, rng: rngFor(seed, 'init') });
  const decisions = new Map();
  for (const event of events) {
    const { kind, round, data } = event;
    if (isDecision(event)) requireLegal(template, state, event);
    if (kind === 'decision') decisions.set(round, { ...decisions.get(round), [data.seat]: data.action });
    if (Object.hasOwn(REPLAY, kind)) state = REPLAY[kind](state, event, template, seed, decisions.get(round) ?? {});
    if (data.state_hash && data.state_hash !== await hashOf(state)) return { differs: event, state };
  }
  return { differs: null, state };
}

const passed = (id, message, detail = {}) => ({ id, status: 'passed', message, detail });
const failed = (id, message, detail = {}) => ({ id, status: 'failed', message, detail });
const skipped = (id, message) => ({ id, status: 'skipped', message, detail: {} });

async function checkReplay(record) {
  const { events } = record;
  const { data: created } = events[0];
  if (!templateById(created.settings.template).meta.replayable) return skipped('replay', '這個範本由主持人決定結果，不能重新計算，所以只檢查紀錄本身。');
  const { differs, state } = await replay(created, events);
  if (differs) return failed('replay', `從頭重新計算後，第 ${differs.seq} 筆的結果對不上。`, { seq: differs.seq });
  if (await hashOf(state) !== record.final_state_hash) return failed('replay', '從頭重新計算後，最後的結果對不上。');
  return passed('replay', '從頭重新計算一次，結果完全相同。');
}

async function checkKnown(ctx, record) {
  const last = record.events.at(-1);
  const mine = await ctx.store.get('events', { world_id: last.world_id, seq: last.seq });
  if (!mine) return skipped('origin', '這個紀元裡沒有這個世界，無法和原本的紀錄對照。');
  return mine.hash === last.hash ? passed('origin', '和紀元裡保存的紀錄一致。') : failed('origin', '和紀元裡保存的紀錄不一致。', { seq: last.seq });
}

async function checkSummary(record) {
  const facts = summarise(record.events);
  const wrong = Object.keys(facts).filter((field) => !sameValue(facts[field], record[field]));
  const last = record.events.findLast(({ data }) => data.state_hash);
  if (last.data.state_hash !== record.final_state_hash) wrong.push('final_state_hash');
  return wrong.length ? failed('summary', '檔案開頭的世界資料和後面的紀錄不符。', { fields: wrong }) : passed('summary', '世界的設定、居民與回合數都和紀錄相符。');
}

const readable = (record) => isObject(record) && record.format === FORMAT && Array.isArray(record.events) && record.events.length > 0
  && record.events.every((event) => isObject(event) && isObject(event.data)) && record.events[0].kind === 'world_created';

const verdict = (checks) => {
  const broken = checks.find((check) => check.status === 'failed');
  return { ok: !broken, summary: broken ? `紀錄有問題：${broken.message}` : '紀錄完整，沒有被改動。', checks };
};

export async function verifyRecord(ctx, record) {
  if (!readable(record)) return verdict([failed('format', '這不是紀元匯出的紀錄檔，或檔案不完整。')]);
  const broken = await brokenEvent(record.events);
  if (broken) return verdict([failed('chain', `第 ${broken.seq} 筆紀錄被改過，或前後接不起來。`, { seq: broken.seq })]);
  const chain = passed('chain', `${record.events.length} 筆紀錄前後相連，沒有缺漏。`, { events: record.events.length });
  // A file can be internally consistent and still be made up, so odd contents must not crash the check.
  try {
    requirePlainNames(record.events);
    return verdict([chain, await checkSummary(record), await checkReplay(record), await checkKnown(ctx, record)]);
  } catch (error) {
    return verdict([chain, failed('content', '紀錄的內容不合規則，無法重新計算。', { reason: error.message })]);
  }
}
