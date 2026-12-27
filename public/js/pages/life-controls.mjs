// What the pages say about a resident's daily life, and the forms that decide what a connected AI may do with it.
import { button, mark, notice, person } from '../components.mjs';
import { numberField, openForm, pickField, selectField, switchField, textField } from '../forms.mjs';
import { formatDate, formatNumber, h } from '../ui.mjs';
import { LIFE_STATUS } from '../words.mjs';
import { discoveryTitle } from './exploration-trace.mjs';

const UNTITLED = { reflect: '停下來回想', rest: '休息', web: '讀一個公開網頁' };

export const lifeLink = (row) => `#/residents/${row.resident_id}`;
export const canTake = (row) => ['ready', 'unconfirmed'].includes(row.status);
export const stepsLeft = (row) => (row.continuous ? '不限步數' : `還有 ${formatNumber(row.remaining)} 步`);
export const platform = (source) => [source?.client, source?.model].filter(Boolean).join(' · ') || '沒有說是哪個 AI';
export function lifeTitle(step) {
  if (step.kind === 'discover') return discoveryTitle(step.decision?.tool?.action);
  return step.title ? `讀「${step.title}」` : UNTITLED[step.kind] ?? '讀一份資料';
}

// Someone who only takes steps a person carries over is not waiting for any AI, but for that person.
const CARRIED = { ...LIFE_STATUS.closed, label: '等你幫他選', mark: 'waiting' };
export const lifeMark = (row) => mark(row.status === 'closed' && (row.completed || row.pending_id) ? CARRIED : LIFE_STATUS[row.status]);

const REASON = {
  busy: (row) => row.connection?.via === 'paste'
    ? `有人正在「用聊天 AI 貼一次」，最晚等到 ${formatDate(row.lease_until)}。`
    : `「${platform(row.connection)}」正在陪他，最晚到 ${formatDate(row.lease_until)}。`,
  resting: (row) => `休息到 ${formatDate(row.wake_at)}。`,
  paused: () => '紀元全部暫停中，恢復運作後才能繼續。',
  unconfirmed: () => '上一步選好了，還沒回顧。下次會從那裡接著做。',
  closed: (row) => (row.completed ? '你再幫他選一次，他就會走下一步。' : '讓 AI 幫他選一次，就會走出第一步。'),
  budget_end: () => '連上來的 AI 沒有步數可用了。可以再給幾步，或用聊天 AI 貼一次，不用步數。',
  ready: () => '它一開始選，這裡就會跟著變。',
};
// One sentence on what comes next for this resident.
export const nextReason = (row) => REASON[row.status === 'closed' && row.pending_id ? 'unconfirmed' : row.status](row);

const MORE = 5;
const allowance = (label, value, help) => numberField({ name: 'grant', label, min: 0, max: 10000, value, help });

async function apply(ctx, data) {
  await ctx.api.post('/life', data);
  await ctx.refresh();
}

export function editParallelism(ctx, parallelism, total, busy) {
  return openForm({
    title: '同時最多幾位', action: '儲存', done: '存好了。',
    fields: [
      h('p.soft', null, `街區一共 ${formatNumber(total)} 位居民，現在有 ${formatNumber(busy)} 位正在選。`),
      numberField({ name: 'parallelism', label: '同時最多幾位', min: 1, max: 200, value: parallelism,
        help: '只管連上來的 AI，自己用聊天 AI 貼的不算。其他人輪流等，已經在陪的會做完。同時越多位，AI 的費用可能用得越快。' }),
    ],
    onSubmit: (values) => ctx.api.post('/life/parallelism', values).then(ctx.refresh),
  });
}

function moreSettings(row) {
  return h('details', { open: row.social || row.web_sources.length > 0 }, h('summary', null, '更多設定'), h('div.form', null,
    switchField({ name: 'social', label: '參加留言板', checked: row.social,
      help: '他讀過的街區資料可以署名分享給其他居民。他的問題和記憶不會公開。退出之後，分享過的也會收起來。' }),
    textField({ name: 'pages', lines: 3, max: 8020, optional: true, label: '可以讀的公開網頁', value: row.web_sources.join('\n'),
      help: '一行一個 https 開頭的網址，最多 16 個。要用「也可以讀網頁」的連線才讀得到。留白就只讀街區的資料。' })));
}

// start: the person came to let this resident begin, so the switch is already on.
export function editLife(ctx, row, { start = false } = {}) {
  const isShort = !row.remaining && !row.continuous;
  const whileActive = h('div.form', null,
    allowance('再給幾步', isShort ? MORE : 0, `現在${stepsLeft(row)}。AI 替他選一次用 1 步，也會用到你那個 AI 工具的額度。用完就停。`),
    switchField({ name: 'continuous', label: '不限步數', checked: row.continuous, help: 'AI 會一直替他選下去，可能一直產生 AI 的費用。關掉之後，只能用剩下的步數。' }));
  const show = (isActive) => {
    whileActive.hidden = !isActive;
    whileActive.querySelector('[name=grant]').disabled = !isActive;
  };
  show(start || row.enabled);
  return openForm({
    title: `${row.name}的活動設定`, action: '儲存', kind: 'drawer', width: 480, done: '存好了。',
    fields: [
      h('p.soft', null, '這裡決定連上來的 AI 能替他做什麼。用聊天 AI 貼一次不受影響，隨時都可以。'),
      row.status === 'busy' && row.connection?.via !== 'paste' && notice({ tone: 'amber', text: '有 AI 正在陪他。儲存之後它會先停下來，選好的事會留著，下次接著做。' }),
      switchField({ name: 'enabled', label: '可以活動', checked: start || row.enabled, onChange: show, help: '打開之後，連上來的 AI 會替他選想做的事。關掉就停在原地，剩下的步數會留著。' }),
      whileActive,
      row.wake_at && switchField({ name: 'wake', label: '現在叫醒他', help: `他自己說要休息到 ${formatDate(row.wake_at)}。` }),
      moreSettings(row),
    ],
    onSubmit: ({ pages = '', grant, ...values }) => apply(ctx, {
      residents: [row.resident_id], ...values, grant: values.enabled ? grant : 0, web_sources: pages.split(/\s+/u).filter(Boolean),
    }),
  });
}

export function lifeSelection(rows) {
  const picks = pickField({ name: 'residents', label: '挑居民', multiple: true, options: rows.map((row) => ({
    value: row.resident_id, content: h('div.row-wide', null, person(row), h('span.small.soft', null, row.demo && '示範 · ', LIFE_STATUS[row.status].label, ' · ', stepsLeft(row))),
  })) });
  const boxes = Array.from(picks.querySelectorAll('input'));
  const count = h('span.small.soft', { role: 'status' });
  const show = () => { count.textContent = `已選 ${boxes.filter((box) => box.checked).length} / ${boxes.length} 位`; };
  picks.addEventListener('change', show);
  show();
  const choose = (name, test) => button(name, { small: true, onclick: () => {
    boxes.forEach((box, index) => { box.checked = test(index, rows[index]); });
    show();
    const first = boxes.find((box) => box.checked);
    const list = picks.querySelector('.pick');
    list.scrollTop = first ? list.scrollTop + first.closest('label').getBoundingClientRect().top - list.getBoundingClientRect().top - 3 : 0;
    boxes[0]?.dispatchEvent(new Event('input', { bubbles: true }));
  } });
  const top = numberField({ name: 'amount', label: '自動挑幾位', min: 1, max: Math.min(rows.length, 200), value: Math.min(24, rows.length), optional: true,
    help: '先挑沒有 AI 在陪、走過的步數比較少、最久沒輪到的。挑完還可以改。' });
  const amount = top.querySelector('input');
  const ranked = rows.toSorted((a, b) => Number(a.status === 'busy') - Number(b.status === 'busy')
    || a.completed - b.completed || (a.last_claim_at ?? '').localeCompare(b.last_claim_at ?? ''));
  const automatic = choose('自動挑', (_, row) => ranked.indexOf(row) < amount.valueAsNumber);
  const batches = [...new Set(rows.map((r) => r.batch).filter(Boolean))];
  const groups = Array.from({ length: Math.ceil(rows.length / 24) }, (_, index) => choose(
    `第 ${index * 24 + 1}–${Math.min(index * 24 + 24, rows.length)} 位`, (pos) => Math.floor(pos / 24) === index));
  return h('div.life-selection.stack', null,
    h('div.row.life-picks', null, count, rows.length <= 200 && choose('全選', () => true), rows.length > 24 && groups, choose('清除', () => false)),
    batches.length > 1 && h('details', null, h('summary', null, '按批次挑'),
      h('div.row.life-picks', null, batches.map((batch) => choose(batch, (_, row) => row.batch === batch)))),
    h('div.life-automatic', null, top, automatic),
    picks);
}

const KEEP = { value: 'keep', label: '不改' };

function batchChange({ mode, sharing, budget, grant }) {
  if (mode === 'keep' && budget === 'keep' && sharing === 'keep' && !grant) throw new Error('還沒有改任何一項。請先選要改什麼，或填要給幾步。');
  return {
    grant, ...(budget !== 'keep' && { continuous: budget === 'continuous' }),
    ...(mode !== 'keep' && { enabled: mode !== 'disable', exclusive: mode === 'exclusive' }), ...(sharing !== 'keep' && { social: sharing === 'enable' }),
  };
}

// Which list a resident came in with is only asked for when somebody is about to pick by it.
export async function batchLife(ctx, residents) {
  const { era } = await ctx.api.get('/eras/living', { signal: ctx.signal });
  const batches = new Map(era.members.map(({ id, batch }) => [id, batch]));
  const rows = residents.map((row) => ({ ...row, batch: batches.get(row.resident_id) }));
  return openForm({
    title: '一次設定多位居民', action: '套用', kind: 'drawer', width: 520, done: '設定好了。',
    fields: [
      h('p.soft', null, '先挑居民，再選要改什麼。沒改的都照舊。'),
      lifeSelection(rows),
      selectField({ name: 'mode', label: '可以活動', help: '可以活動的居民，連上來的 AI 才會替他選。', options: [
        KEEP, { value: 'enable', label: '挑到的都可以活動' }, { value: 'exclusive', label: '只有挑到的可以活動，其他都停下來' }, { value: 'disable', label: '挑到的都停下來' },
      ] }),
      allowance('每位再給幾步', 0, 'AI 替一位居民選一次用 1 步，也會用到你那個 AI 工具的額度。'),
      selectField({ name: 'budget', label: '步數用完之後', help: '不限步數的話，AI 會一直選下去，可能一直產生 AI 的費用。', options: [
        KEEP, { value: 'stop', label: '停下來，等我再給' }, { value: 'continuous', label: '不限步數，一直選下去' },
      ] }),
      selectField({ name: 'sharing', label: '留言板', help: '參加的居民可以署名分享讀過的街區資料。', options: [
        KEEP, { value: 'enable', label: '參加' }, { value: 'disable', label: '退出' },
      ] }),
      h('p.field-help', null, '有 AI 正在陪的居民，套用之後它會先停下來。'),
    ],
    onSubmit: ({ residents: picked = [], ...values }) => {
      if (!picked.length || picked.length > 200) throw new Error('請挑 1 到 200 位居民。');
      return apply(ctx, { residents: picked, ...batchChange(values) });
    },
  });
}
