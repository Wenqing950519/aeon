// Record files: one world's complete activity log in a form anyone can check later.
import { hashOf, sameValue } from './canonical.mjs';
import { rngFor } from './engine.mjs';
import { mustFind } from './errors.mjs';
import { isInteger, isObject } from './input.mjs';
import { GENESIS, eventHash } from './tx.mjs';
import { templateById } from '../templates/index.mjs';
import { isSeatName, MAX_SEATS } from '../templates/shape.mjs';

const FORMAT = 'aeon-record-1';

const STATUS_AFTER = { world_created: 'draft', world_started: 'running', world_paused: 'paused', world_resumed: 'running', limit_reached: 'limit_reached', world_finished: 'finished' };

// The other entries that move the limits of a world, see recordedLimits().
const LIMITS_CHANGE = ['world_parallelism_changed', 'world_rounds_changed'];

const isDecision = ({ kind }) => kind === 'decision' || kind === 'step';

// Older worlds have no explicit parallelism. It and the number of rounds change independently of each other.
export function recordedLimits(events) {
  let limits = events[0].data.limits;
  for (const { kind, data } of events) {
    if (kind === 'world_resumed') {
      if (limits.parallelism !== data.limits.parallelism) throw new Error('unexpected parallelism on resume');
      limits = data.limits;
    } else if (kind === 'world_parallelism_changed') {
      limits = { ...limits, parallelism: data.parallelism };
    } else if (kind === 'world_rounds_changed') {
      limits = { ...limits, max_rounds: data.max_rounds };
    } else if (kind !== 'world_created') continue;
    if (limits.parallelism !== undefined && !isInteger(limits.parallelism, 1, MAX_SEATS)) throw new Error('invalid parallelism');
  }
  return limits;
}

// Everything in the file besides the events is derived from them, so it cannot drift from them. They come one after the
// other, and only the few that change the world itself are kept.
function startSummary() {
  const turning = [];
  const versions = new Map();
  let [round, latest] = [0, null];
  return {
    add(event) {
      const { kind, data } = event;
      if (Object.hasOwn(STATUS_AFTER, kind) || LIMITS_CHANGE.includes(kind)) turning.push(event);
      if (kind === 'world_created') for (const { seat } of data.seats) versions.set(seat, new Map());
      if (isDecision(event)) versions.get(data.seat).set(data.memory_version, data.memory_hash);
      round = Math.max(round, event.round);
      latest = event;
    },
    end() {
      const [{ world_id: worldId, data: created }] = turning;
      return {
        world_id: worldId,
        settings: created.settings,
        limits: recordedLimits(turning),
        status: STATUS_AFTER[turning.findLast(({ kind }) => Object.hasOwn(STATUS_AFTER, kind)).kind],
        round,
        residents: created.seats.map((entry) => ({ ...entry, memory_used: [...versions.get(entry.seat)].map(([id, hash]) => ({ id, hash })) })),
        head_hash: latest.hash,
      };
    },
  };
}

function summarise(events) {
  const summary = startSummary();
  events.forEach(summary.add);
  return summary.end();
}

// What stands before the events in the file says something about all of them. So they are read twice, some at a time: once
// to sum them up and once to write them. Even the largest world takes little memory that way.
const AT_ONCE = 1000;

// Entries are only ever added, so up to the latest one of a moment every reading finds the same.
async function* readLog(store, id, latest) {
  for (let after = 0; after < latest;) {
    const events = (await store.list('events', { where: { world_id: id, seq: { gt: after } }, order: 'seq', limit: AT_ONCE })).filter(({ seq }) => seq <= latest);
    if (!events.length) return;
    yield events;
    after = events.at(-1).seq;
  }
}

async function* writeRecord(ctx, { id, state }, latest) {
  const summary = startSummary();
  for await (const events of readLog(ctx.store, id, latest)) events.forEach(summary.add);
  const facts = summary.end();
  yield JSON.stringify({ format: FORMAT, exported_at: new Date(ctx.now()).toISOString(), ...facts, final_state_hash: await hashOf(state), events: [] }).slice(0, -']}'.length);
  let written = null;
  for await (const events of readLog(ctx.store, id, latest)) {
    yield (written ? ',' : '') + JSON.stringify(events).slice(1, -1);
    written = events.at(-1).hash;
  }
  if (written !== facts.head_hash) throw new Error('everything was replaced while the record was exported');
  yield ']}';
}

// Resolves to the text of the file, part by part. Whatever happens meanwhile, all of it is from this moment.
export async function exportRecord(ctx, id) {
  const [[found], [latest]] = await ctx.store.readAll([
    { table: 'worlds', where: { id } }, { table: 'events', where: { world_id: id }, order: '-seq', limit: 1, columns: ['seq'] },
  ]);
  return writeRecord(ctx, mustFind(found, 'world'), latest.seq);
}

const HASHED = 500; // events at a time. On a busy computer, waiting for one after the other takes twenty times as long.

// The first event that does not fit the chain, or null. after: the event before them, if they are not the first ones.
export async function brokenEvent(events, after = { seq: 0, hash: GENESIS }) {
  let previous = after;
  for (let first = 0; first < events.length; first += HASHED) {
    const some = events.slice(first, first + HASHED);
    const hashes = await Promise.all(some.map(eventHash));
    for (const [index, event] of some.entries()) {
      const linked = event.seq === previous.seq + 1 && event.prev_hash === previous.hash && event.world_id === events[0].world_id;
      if (!linked || event.hash !== hashes[index]) return event;
      previous = event;
    }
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
    if (kind === 'decision') {
      if (!decisions.has(round)) decisions.set(round, {});
      decisions.get(round)[data.seat] = data.action;
    }
    if (Object.hasOwn(REPLAY, kind)) state = REPLAY[kind](state, event, template, seed, decisions.get(round) ?? {});
    if (kind === 'round_settled') decisions.delete(round);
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
  const { world_id: worldId, seq, hash } = record.events.at(-1);
  const [[mine], [newest]] = await ctx.store.readAll([
    { table: 'events', where: { world_id: worldId, seq } },
    { table: 'events', where: { world_id: worldId }, order: '-seq', limit: 1 },
  ]);
  if (!newest) return skipped('origin', '這個紀元裡沒有這個世界，無法和原本的紀錄比對。');
  if (mine?.hash !== hash) return failed('origin', '和紀元裡保存的紀錄不一致。', { seq });
  const later = newest.seq - seq;
  return passed('origin', `和紀元裡保存的紀錄一致。${later ? `匯出之後，這個世界又多了 ${later} 筆。` : ''}`, { later });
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

// A file that agrees with itself may still have been written by somebody else. Only a look at the original settles that.
const UNCONFIRMED = {
  passed: '這份紀錄前後一致，重新計算的結果也相同。不過這裡沒有原始紀錄可以比對，不能確認它就是原本那一份。',
  skipped: '這份紀錄前後一致。不過這裡沒有原始紀錄可以比對，不能確認它就是原本那一份。',
};

function verdict(checks) {
  const broken = checks.find((check) => check.status === 'failed');
  if (broken) return { ok: false, confirmed: false, summary: `紀錄有問題：${broken.message}`, checks };
  const outcome = Object.fromEntries(checks.map(({ id, status }) => [id, status]));
  const confirmed = outcome.origin === 'passed';
  return { ok: true, confirmed, summary: confirmed ? '紀錄完整，沒有被改動。' : UNCONFIRMED[outcome.replay], checks };
}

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
