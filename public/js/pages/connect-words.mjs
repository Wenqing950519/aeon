// What a connection may do, in one sentence, said back before it is made, and the request that makes it. Nothing here
// touches the page or the network, so a test can hold every kind of connection against what the server really does.
import { isResearch } from '../space.mjs';
import { formatMoment, formatNumber } from '../ui.mjs';

const DAY = 86_400_000;
const NAMED = 3;

// A resident who may begin has at least the steps that were asked for, and no longer goes on without a limit. The server
// does both; this is how it is said beforehand.
export const stepsAfterStart = ({ remaining }, steps) => Math.max(remaining, steps);
export const LIMITED_AGAIN = '原本設的「不限步數」會關掉。';

export const MOST_STARTED = 200; // As many residents as one request may start.

// A research space can retain a record of an old connection but never use it for daily life.
export const archived = (key) => isResearch && key.scope.type.startsWith('life');
export const isOver = (key) => archived(key) || ['spent', 'expired', 'revoked'].includes(key.status);

const listOf = (names) => (names.length > NAMED ? `${names.slice(0, 2).join('、')}等 ${formatNumber(names.length)} 位` : names.join('、'));
const namesOf = (rows) => listOf(rows.map(({ name }) => name));
const nameIn = (items, field, id) => items.find((item) => item[field] === id)?.name;

// Whom a life connection is for, and which of them cannot do anything until they are given a few steps. The server
// looks once more when the connection is made, so that nobody gets steps twice.
export function audienceOf({ residents }, { person, residents: picked = [] }) {
  const started = residents.filter(({ enabled }) => enabled);
  const chosen = {
    any: () => (started.length ? started : residents).slice(0, MOST_STARTED),
    group: () => residents.filter(({ resident_id: id }) => picked.includes(id)),
  }[person]?.() ?? residents.filter(({ resident_id: id }) => id === person);
  const canGoOn = (row) => row.enabled && (row.continuous || row.remaining > 0 || (row.status === 'busy' && row.connection?.via !== 'paste'));
  return { chosen, idle: chosen.filter((row) => !canGoOn(row)) };
}

// What happens to residents that could not do anything yet. endless: only their steps make the connection stop.
function sayStart(idle, { steps, endless }) {
  if (!idle.length) return null;
  const isNew = idle.some(({ enabled }) => !enabled);
  const isMany = idle.length > 1;
  const total = steps && idle.some(({ remaining }) => remaining) && idle.reduce((sum, row) => sum + stepsAfterStart(row, steps), 0);
  const given = total ? `${isMany ? '他們' : ''}一共 ${formatNumber(total)} 步` : `${isMany ? '每位' : ''}${isNew ? '先給' : '會再給'}${steps ? ` ${steps} ` : '幾'}步`;
  return [
    isNew ? `建立之後，${namesOf(idle)}就可以開始活動` : `${namesOf(idle)}的步數用完了`, `，${given}`, endless && '，用完就停', '。',
    idle.some(({ continuous }) => continuous) && LIMITED_AGAIN,
  ].filter(Boolean).join('');
}

// What makes it stop, other than its own limit: the steps of the residents, or nothing but the person.
function sayStop(chosen, idle, { steps, endless }) {
  const free = chosen.filter((row) => row.enabled && row.continuous);
  if (free.length) return endless && `${namesOf(free)}不限步數，會一直選到你收回為止，可能一直產生 AI 的費用。`;
  if (idle.length || !chosen.length) return null;
  const left = chosen.reduce((sum, { remaining }) => sum + remaining, 0);
  if (!endless && left >= steps) return null;
  return `${chosen.length > 1 ? '他們一共' : chosen[0].name}還有 ${formatNumber(left)} 步，用完就停。`;
}

// Nobody can be accompanied while all of them sleep, which can be for days. Whoever is given steps wakes up.
function sayRest(chosen, idle) {
  if (idle.length || !chosen.length || chosen.some(({ status }) => status !== 'resting')) return null;
  const first = chosen.map(({ wake_at: at }) => at).toSorted()[0];
  return `${chosen.length > 1 ? '他們都' : chosen[0].name}還在休息，${formatMoment(first)} 之後才會繼續。`;
}

function sayLife(choices, values) {
  const { chosen, idle } = audienceOf(choices, values);
  const who = values.person === 'any' ? '輪流陪居民' : `陪${namesOf(chosen) || '你挑的居民'}`;
  const until = values.endless ? '不限次數' : values.steps && `最多選 ${values.steps} 次`;
  return [[`會${who}過日子`, until].filter(Boolean).join('，'), values.web && '也可以讀你核准的網頁', [sayStart(idle, values), sayStop(chosen, idle, values), sayRest(chosen, idle)]];
}

const MAY = {
  all({ worlds }) {
    const hosts = worlds.some(({ hosted }) => hosted) ? '，或在沒有替居民做決定的回合當主持人' : '';
    const apart = worlds.some(({ study }) => study) ? '，也不能參加用研究副本的世界' : '';
    const note = isResearch ? apart && '使用研究副本的世界，要另外為那個世界建立連線。' : `不能陪居民過日子${apart}，需要的話另外建立一條。`;
    return [`可以替世界裡的居民做決定${hosts}，也能做你交辦的事`, null, note];
  },
  life: sayLife,
  world({ worlds }, { world_id: id }) {
    const world = worlds.find((item) => item.id === id);
    if (!world) return ['只能參加你選的那個世界'];
    return [`只能參加「${world.name}」，替那裡的居民做決定${world.hosted ? '，或在沒有替居民做決定的回合當主持人' : ''}`];
  },
  assignment: () => ['只能做你交辦的事'],
  resident({ residents }, { resident_id: id }) {
    const name = nameIn(residents, 'resident_id', id);
    return [name ? `只能扮演「${name}」，也做你交辦給他的事` : '只能扮演你選的那位居民'];
  },
  host: () => ['只能當自由世界的主持人'],
};

function sayEnd(days, now) {
  if (!(days > 0)) return null;
  const end = new Date(now + days * DAY);
  const year = end.getFullYear() === new Date(now).getFullYear() ? '' : `${end.getFullYear()} 年 `;
  return `${year}${end.getMonth() + 1} 月 ${end.getDate()} 日之後失效，隨時可以收回。`;
}

// choices: { worlds, residents } as the API lists them. values: the form as it stands, complete or not.
export function sayBack(choices, values, now = Date.now()) {
  const [what, also, more] = MAY[values.type](choices, values);
  return [`「${values.label || '這條連線'}」${[what, also].filter(Boolean).join('，')}。`, more, sayEnd(values.days, now)].flat().filter(Boolean).join('');
}

function scopeOf({ type, world_id, resident_id, person, residents, web }) {
  if (type !== 'life') return { type, ...(type === 'world' && { world_id }), ...(type === 'resident' && { resident_id }) };
  const whom = { any: {}, group: { resident_ids: residents } }[person] ?? { resident_id: person };
  return { type: web ? 'life_web' : 'life', ...whom };
}

// The whole request for what the sentence says. request_id: one for each time the form is opened, so that pressing the
// button again after an answer was lost does not make a second connection.
export function toRequest(choices, values, request_id) {
  const { type, label, days, steps, endless } = values;
  const request = { request_id, label, days, scope: scopeOf(values) };
  if (type !== 'life') return request;
  const idle = audienceOf(choices, values).idle.map(({ resident_id: id }) => id);
  return { ...request, ...(!endless && { step_limit: steps }), ...(idle.length > 0 && { start: { residents: idle, steps } }) };
}
