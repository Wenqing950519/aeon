// New visits always start with a fresh shared allowance.
import { isOwnComputer } from '../address.mjs';
import { choice, notice } from '../components.mjs';
import { numberField, openForm, readForm, selectField, switchField, textField } from '../forms.mjs';
import { fill, h } from '../ui.mjs';
import { abilityPreview, searchScopeLabel } from './exploration-capability.mjs';
import { lifeSelection } from './life-controls.mjs';

const presets = [30, 60, 120, 240];
const duration = (mins) => mins % 60 ? `${mins} 分鐘` : `${mins / 60} 小時`;
const span = (mins) => mins % 1 ? `${Math.round(mins * 60)} 秒` : duration(mins);

function timeFields(value) {
  const custom = numberField({ name: 'minutes', label: '自訂分鐘數', min: 1, max: 1440, value });
  const input = custom.querySelector('input');
  custom.hidden = presets.includes(value);
  const select = choice({
    label: '這次有多久', options: [...presets.map((mins) => ({ value: mins, label: duration(mins) })), { value: 0, label: '自訂' }],
    value: custom.hidden ? value : 0,
    onChange: (mins) => {
      custom.hidden = Boolean(mins);
      if (mins) input.value = mins;
      else input.focus();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  });
  return h('div.stack', null, h('strong', null, '這次有多久'), select, custom);
}

function pickResidents(rows, previous) {
  const chosen = new Set(previous ?? rows.slice(0, 200).map((r) => r.resident_id));
  const picks = lifeSelection(rows);
  for (const box of picks.querySelectorAll('input[type=checkbox]')) {
    box.name = 'resident_ids';
    box.checked = chosen.has(box.value);
  }
  picks.dispatchEvent(new Event('change'));
  const available = picks.querySelectorAll('input:checked').length;
  return h('details', null, h('summary', null, '檢查或更改參與居民'),
    h('div.form', null, available < chosen.size && h('p.small.soft', null, `其中 ${chosen.size - available} 位已不在本紀元的居民名單。`), picks));
}

const searchHelp = {
  web: '紀元將居民選的公開查詢詞送給外部檢索服務，可查學術、書目等公開 HTTPS 網頁。可從搜尋結果選擇可讀的正文，無需先列網站。搜尋與開啟正文各用一次網路次數。無法登入、付款或下載檔案。',
  wiki: '紀元代查中、英文維基百科條目。搜尋與開啟正文各用一次網路次數。',
};

function searchFields(previous) {
  const value = previous.search ? previous.search_scope ?? 'wiki' : 'web';
  return [
    switchField({ name: 'search', label: '允許自主公開搜尋', help: '居民可自己提出查詢詞。本場須勾選並確認搜尋範圍。' }),
    selectField({ name: 'search_scope', label: '搜尋範圍', value, help: h('span.explore-search-help'),
      options: ['web', 'wiki'].map((scope) => ({ value: scope, label: searchScopeLabel(scope) })) }),
  ];
}

function limits(previous, ability, budget) {
  const { parallelism = 1 } = previous;
  return h('details', null, h('summary', null, '進階設定'),
    h('div.form', null, h('div.explore-limits', null,
      numberField({ name: 'step_limit', label: '本場總步數', value: 1000, min: 1, max: 10000 }),
      numberField({ name: 'parallelism', label: '同時最多幾位', value: parallelism, min: 1, max: 200 }),
      numberField({ name: 'web_limit', label: '網路次數', value: 0, min: 0, max: 10000 })),
    numberField({ name: 'grant', label: '本場每位另給幾步', value: '', optional: true, min: 0, max: 10000,
      help: '留空就共用本場總步數，不扣日常步數。填數字則先扣日常步數，再用每位加給，仍受本場總步數限制。' }),
    budget,
    h('p.field-help', null, '網路次數由指定頁閱讀、搜尋與開啟正文共用。填入次數即可讀取活動設定裡核准的網址。用完仍可離線活動。'),
    searchFields(previous),
    switchField({ name: 'compute', label: '允許隔離運算', help: '限離線資料計算，可保存結果。' }),
    switchField({ name: 'social', label: '允許居民合作', help: '可以發出邀請、回應或公開指定內容。' }),
    ability));
}

function preview(rows, values, district) {
  const { minutes, grant, step_limit: limit, parallelism } = values;
  const shared = grant === undefined;
  const available = (r) => shared ? limit : (r.enabled ? (r.continuous ? Infinity : r.remaining) : 0) + grant;
  const total = rows.reduce((sum, r) => sum + available(r), 0);
  const count = (test) => rows.filter(test).length;
  const pages = count((r) => available(r) > 0 && r.web_sources.length);
  const waiting = count((r) => r.status === 'resting');

  const empty = count((r) => available(r) <= 0);
  const steps = Math.min(total, limit);
  const capable = rows.length - empty;
  const held = rows.length < 1 || rows.length > 200 ? '請選 1 到 200 位居民。'
    : values.search && !values.web_limit ? '要允許自主公開搜尋，請在進階設定填入網路次數。'
      : steps <= 0 && '目前沒有可用步數。請在進階設定確認本場總步數，並清空每位加給以共用額度。';
  return {
    held,
    roster: [`已選 ${rows.length} 位`, waiting && `${waiting} 位休息中`, empty && `${empty} 位無可用步數`].filter(Boolean).join(' · '),
    timing: minutes > 0 && minutes <= 1440 && `雲端首次成功領到居民時開始計時，已包含最後 ${span(Math.min(10, minutes / 10))} 的收尾時間。`,
    ability: abilityPreview(values, pages),
    budget: limit && parallelism ? `最多 ${steps} 步，同時最多 ${Math.min(capable, district, parallelism)} 位。達到上限就提前收尾。` : '',
    recap: held || !limit || !minutes || !parallelism ? held || '請填好時間和進階設定。' : [
      h('strong', null, `${rows.length} 位居民共用這 ${duration(minutes)}。`),
      h('p.small.soft', null, shared ? '未啟用的居民也能參加，不扣日常步數。' : '本場先用日常步數，再用每位加給。', '休息中的居民不會被叫醒。'),
    ],
  };
}

export function explorationForm(ctx, { residents, paused, parallelism }, previous = {}, submit) {
  const summary = h('div.explore-preview.stack-tight', { 'aria-live': 'polite' });
  const roster = h('p.small.soft');
  const timing = h('p.field-help');
  const ability = h('div.stack');
  const budget = h('p.field-help');
  const allowed = h('p.field-help');
  const overlay = openForm({
    title: '開始限時探索', action: '建立本次連線並複製提示詞', width: 620,
    fields: [
      h('div.stack-tight', null, h('strong', null, ctx.spaceName, ' · 參與居民'), roster),
      pickResidents(residents, previous.resident_ids),
      h('div.stack-tight', null, timeFields(previous.minutes ?? 240), timing),
      textField({ name: 'reading_hint', label: '本場閱讀方向', value: previous.reading_hint, max: 240, optional: true,
        placeholder: '博弈論、《理想國》，也找找不同看法',
        help: '可填任意主題或書名，讓居民自行選擇如何探索。這段文字不會自動送給搜尋服務，留空即不指定方向。' }),
      h('div.stack-tight', null, limits(previous, ability, budget), allowed),
      h('p.field-help', null, '達到進階設定的保護上限會提前收尾。請在 AI 工具另設費用上限。'),
      isOwnComputer(location.hostname) && h('p.field-help', null, '目前只在這台電腦開放，請交給同一台電腦上的 AI 工具。'),
      paused && notice({ tone: 'amber', text: '紀元全部暫停中，恢復運作之後才能開始。' }),
      summary,
    ],
    onSubmit: async ({ amount, ...values }) => {
      if (sending) return;
      sending = true;
      try {
        if (values.grant === undefined) values.time_first = true;
        const made = await ctx.api.post('/explorations', values);
        if (!overlay.node.open) return;
        overlay.close();
        submit(made);
      } finally {
        sending = false;
      }
    },
  });
  let sending = false;
  const form = overlay.node.querySelector('form');
  const send = overlay.node.querySelector('button[type=submit]');
  const scope = form.elements.search_scope;
  const scopeField = scope.closest('.field');
  const scopeHelp = scopeField.querySelector('.explore-search-help');
  const show = () => {
    const searching = form.elements.search.checked;
    scope.disabled = scopeField.hidden = !searching;
    fill(scopeHelp, searchHelp[scope.value]);
    const values = readForm(form);
    const ids = new Set(values.resident_ids);
    const view = preview(residents.filter((r) => ids.has(r.resident_id)), values, parallelism);
    fill(roster, view.roster);
    fill(timing, view.timing);
    fill(ability, view.ability);
    fill(budget, view.budget);
    fill(allowed, ['離線探索', values.web_limit > 0 && `網路共 ${values.web_limit} 次`,
      values.search && searchScopeLabel(values.search_scope), values.compute && '隔離運算', values.social && '居民合作'].filter(Boolean).join(' · '));
    fill(summary, view.recap);
    send.disabled = Boolean(paused || sending || view.held);
  };
  form.classList.add('explore');
  form.addEventListener('input', show);
  show();
}
