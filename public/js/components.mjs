// Building blocks for pages. Each function returns a DOM node; none of them keeps state outside it.
import { icon, markIcon } from './icons.mjs';
import { fill, formatNumber, h, UNKNOWN } from './ui.mjs';

// ---- Buttons ----

// variant: 'primary' (one per view), 'danger', 'quiet', or nothing. With href it is a link that looks the same.
// form is the id of the form a submit button outside it belongs to.
export function button(label, { icon: name, variant, small, href, onclick, disabled, title, type = 'button', form } = {}) {
  const selector = [href ? 'a' : 'button', 'btn', variant && `btn-${variant}`, small && 'btn-small'].filter(Boolean).join('.');
  const props = href ? { href, title } : { type, form, disabled, title, onclick: onclick && ((event) => onclick(event.currentTarget)) };
  return h(selector, props, name && icon(name), label);
}

export function iconButton(name, label, { small, onclick } = {}) {
  return h(`button.btn.btn-quiet.btn-icon${small ? '.btn-small' : ''}`, {
    type: 'button', 'aria-label': label, title: label, onclick: (event) => onclick(event.currentTarget),
  }, icon(name));
}

// ---- Status, entities, residents ----

// Takes an entry from words.mjs: mark(WORLD_STATUS[world.status])
export const mark = (state) => h(`span.mark.t-${state.tone}`, null, markIcon(state.mark), state.label);

// The same mark without visible text. The label stays available to screen readers.
export const markOnly = (state) => h(`span.mark.t-${state.tone}`, { title: state.label }, markIcon(state.mark), h('span.sr-only', null, state.label));

const ENTITY_TONE = { resident: 'resident', world: 'world', task: 'task', alert: 'neutral', key: 'neutral', connect: 'neutral', lesson: 'resident', neutral: 'neutral' };

// kind: resident, world, task, lesson, alert, key, connect
export const entity = (kind) => h(`span.entity.t-${ENTITY_TONE[kind]}`, null, icon(kind === 'neutral' ? 'settings' : kind));

// The colours the API hands out, in its order. Each one always lands on the same validated slot.
const STORED_COLORS = ['#3b82f6', '#f97316', '#10b981', '#a855f7', '#ef4444', '#14b8a6', '#eab308', '#ec4899', '#6366f1', '#84cc16', '#06b6d4', '#f43f5e'];
const SLOTS = 8;

// For a colour picker: what to send to the API, and what to paint.
export const RESIDENT_COLORS = STORED_COLORS.slice(0, SLOTS).map((value) => ({ value, paint: residentColor(value) }));

export function residentColor(stored) {
  if (!stored) return 'var(--neutral)';
  const index = STORED_COLORS.indexOf(stored.toLowerCase());
  const slot = index >= 0 ? index : [...stored].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
  return `var(--cat-${(slot % SLOTS) + 1})`;
}

// size: 'l' or 'xl'; away dims a retired resident
export function avatar({ name, color }, { size, away } = {}) {
  const selector = ['span', 'avatar', size && `avatar-${size}`, away && 'is-away'].filter(Boolean).join('.');
  return h(selector, { title: name, 'aria-hidden': true, style: { '--who': residentColor(color) } }, [...(name ?? '？')][0]);
}

export function avatarGroup(residents, { max = 6 } = {}) {
  const rest = residents.length - max;
  return h('span.avatars', { role: 'img', 'aria-label': residents.map(({ name }) => name).join('、') },
    residents.slice(0, max).map((resident) => avatar(resident)), rest > 0 && h('span.more', null, `另有 ${rest} 位`));
}

export const person = (resident, options) => h('span.row', null, avatar(resident, options), h('span.clip', null, resident.name));

// ---- Page frame and regions ----

// crumb: { label, href } leads back to the list. body fills the rest of the window.
export function pageFrame({ title, crumb, aside, actions = [], body }) {
  return h('div.page', null,
    h('header.page-head', null,
      h('div', null, crumb && h('a.crumb', { href: crumb.href }, icon('back'), crumb.label), h('div.row', null, h('h1.clip', null, title), aside)),
      actions.length > 0 && h('div.page-actions', null, actions)),
    h('div.page-body', null, body));
}

export function panel({ title, tools = [], body, scroll = false }) {
  return h('section.panel', { 'aria-label': title },
    h('header.panel-head', null, h('h2', null, title), tools.length > 0 && h('div.panel-tools', null, tools)),
    h(`div.panel-body${scroll ? '.scroll' : ''}`, scroll && { 'data-scroll': title }, body));
}

// The strip at the top of a page. note says in a few words what the small chart counts. span sets the relative width.
export function tile({ label, about, value, unit, note, chart, href, span = 1 }) {
  return h(href ? 'a.tile' : 'div.tile', { href, style: { '--span': span } },
    h(`span.tile-label.t-${about ? ENTITY_TONE[about] : 'neutral'}`, null, about && icon(about), label, note && h('span.tile-note', null, note)),
    h(`span.tile-value${value == null ? '.is-unknown' : ''}`, null, typeof value === 'number' ? formatNumber(value) : value ?? UNKNOWN, unit && value != null && h('small', null, unit)),
    h('span.tile-chart', null, chart));
}

export const tiles = (...cells) => h('div.tiles', null, cells);

// ---- Lists and tables ----

export const rows = (items, { tight } = {}) => h(`ul.rows${tight ? '.rows-tight' : ''}`, null, items.map((item) => (item.tagName === 'LI' ? item : h('li', null, item))));

export const facts = (pairs) => h('dl.facts', null, pairs.filter(Boolean).map(([label, value]) => [h('dt', null, label), h('dd', null, value ?? UNKNOWN)]));

function barCell(value, largest, { tone = 'neutral', color }, row) {
  if (value == null) return UNKNOWN;
  return h(`span.cell-bar.t-${tone}`, { style: color ? { '--tone': color(row) } : {} },
    h(`i${value ? '' : '.is-zero'}`, { style: { '--share': `${largest ? (value / largest) * 100 : 0}%` } }), h('span', null, formatNumber(value)));
}

const openWithKeyboard = (open) => (event) => {
  if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    open();
  }
};

// columns: [{ label, cell: (row) => node or text, number, bar: (row) => value, tone, color: (row) => css }]. A `bar` column draws a small bar beside its number.
// A row that opens something needs an id: the keyboard stays on it when the table is drawn again.
export function table({ label, columns, rows: items, onOpen, isSelected }) {
  const largest = columns.map(({ bar }) => (bar ? Math.max(0, ...items.map((row) => bar(row) ?? 0)) : 0));
  const head = columns.map((column) => h(`th${column.number || column.bar ? '.is-number' : ''}`, { scope: 'col' }, column.label));
  const line = (row) => {
    const open = onOpen && (() => onOpen(row));
    const props = open && { tabindex: 0, onclick: open, onkeydown: openWithKeyboard(open), 'aria-selected': isSelected?.(row) ? 'true' : null, 'data-focus': `${label}-${row.id}` };
    return h(`tr${open ? '.is-link' : ''}`, props, columns.map((column, index) => h(`td${column.number || column.bar ? '.is-number' : ''}`, null,
      column.bar ? barCell(column.bar(row), largest[index], column, row) : column.cell(row))));
  };
  return h('div.table-wrap', { 'data-scroll': label }, h('table.table', { 'aria-label': label }, h('thead', null, h('tr', null, head)), h('tbody', null, items.map(line))));
}

const PAGER = { back: '上一頁', forward: '下一頁', here: (first, last) => `${first} 到 ${last}`, total: (count) => `，共 ${count}` };

// The way through a list too long for one page: list is { from, shown, total }, or { from, shown, has_more } where nobody
// counts how long it is. onMove(from) opens another part, and size is the length of a full page. A list that fits only
// says how long it is.
export function pager({ from, shown, total, has_more: hasMore = from + shown < total }, { size, name, onMove }) {
  if (from === 0 && !hasMore) return h('span.num.quiet', null, formatNumber(shown));
  const step = (shape, to, isOpen) => {
    const node = iconButton(shape, PAGER[shape], { small: true, onclick: () => isOpen && onMove(to) });
    node.setAttribute('data-focus', `${name}-${shape}`);
    if (!isOpen) node.setAttribute('aria-disabled', 'true'); // not disabled: the keyboard would be lost on the last page
    return node;
  };
  return h('span.pager', { role: 'group', 'aria-label': name },
    h('span.num.quiet', null, PAGER.here(formatNumber(from + 1), formatNumber(from + shown)), total !== undefined && PAGER.total(formatNumber(total))),
    step('back', Math.max(0, from - size), from > 0), step('forward', from + size, hasMore));
}

// How much of a limit is used. text explains it to screen readers and on hover.
export const meter = (value, limit, { text, tone = 'resident' }) => h(`span.meter.t-${tone}`, { role: 'img', 'aria-label': text, title: text },
  h('i', { style: { '--v': `${limit ? Math.min(1, value / limit) * 100 : 0}%` } }));

const IMPORTANCE = { most: 10, text: (value) => `重要程度 ${value}，最高 10` };

// The importance of a lesson or a memory, 1 to 10
export const importanceBar = (value) => h('span.importance', null, meter(value, IMPORTANCE.most, { text: IMPORTANCE.text(value) }), h('span.num', { 'aria-hidden': true }, formatNumber(value)));

// ---- Tabs and choices ----

// items: [{ id, label, count, draw: () => node, tools: () => node }]. Only the open tab is drawn; its tools sit on the right of the tabs.
// onSelect(id) lets a page remember it in the address.
export function tabs({ label, items, selected = items[0].id, onSelect }) {
  const content = h('div.tab-panel', { role: 'tabpanel', tabindex: -1 });
  const tools = h('div.panel-tools');
  const heads = items.map(({ id, label: text, count }) => h('button', { type: 'button', role: 'tab', 'data-focus': `tab-${id}`, onclick: () => open(id) }, text, count != null && h('span.num', null, count)));
  function open(id, announce = true) {
    for (const [index, item] of items.entries()) {
      heads[index].setAttribute('aria-selected', String(item.id === id));
      heads[index].tabIndex = item.id === id ? 0 : -1;
      if (item.id === id) {
        content.setAttribute('aria-label', item.label);
        fill(content, item.draw());
        fill(tools, item.tools?.());
      }
    }
    if (announce) onSelect?.(id);
  }
  function move(event) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = (heads.indexOf(document.activeElement) + step + items.length) % items.length;
    open(items[next].id);
    heads[next].focus();
  }
  open(items.some(({ id }) => id === selected) ? selected : items[0].id, false);
  return h('div.panel', null, h('div.tabs', null, h('div.tab-list', { role: 'tablist', 'aria-label': label, onkeydown: move }, heads), tools), content);
}

// A filter with two to five options: choice({ label, options: [{ value, label }], value, onChange })
export function choice({ label, options, value, onChange }) {
  const group = h('div.choice', { role: 'group', 'aria-label': label });
  const select = (picked) => { for (const node of group.children) node.setAttribute('aria-pressed', String(node.dataset.value === String(picked))); };
  fill(group, options.map((option) => h('button', { type: 'button', 'data-value': option.value, 'data-focus': `${label}-${option.value}`, onclick: () => { select(option.value); onChange(option.value); } }, option.label)));
  select(value);
  return group;
}

const optionNode = ({ value, label, options }) => (options ? h('optgroup', { label }, options.map(optionNode)) : h('option', { value }, label));

// A drop-down that filters at once, without a form around it. options: [{ value, label }], or [{ label, options }] for
// some that belong together.
export function filterSelect({ label, options, value, onChange }) {
  const node = h('select.input.filter', { 'aria-label': label, 'data-focus': label, onchange: () => onChange(node.value) }, options.map(optionNode));
  node.value = value ?? '';
  return node;
}

// ---- States and messages ----

// One sentence, one action. page: centred, for a whole empty page. isAlone: there is no frame with a title around it.
export const emptyState = ({ title, text, action, page = false, isAlone = false }) => h(`div.empty${page || isAlone ? '.is-page' : ''}`, null, title && h(isAlone ? 'h1' : 'h2', null, title), text && h('p', null, text), action);

export const errorState = (error, retry) => h('div.empty', { role: 'alert' }, h('p', null, error.message), retry && button('再試一次', { onclick: retry }));

export const loading = () => h('div.loading', { 'aria-label': '載入中' });

// tone: 'neutral', 'amber' or 'red'
export function notice({ tone = 'neutral', text, action }) {
  const shape = { amber: 'attention', red: 'critical' }[tone] ?? 'notice';
  return h(`div.notice.t-${tone}`, null, markIcon(shape), h('span.grow', null, text), action);
}

// Text the admin has to carry elsewhere, such as a key or a prompt. what: the few words that name it, for everybody who
// hears the button without seeing what stands around it. onCopy() runs whichever way the text gets onto the clipboard.
// variant is that of the button.
export function copyField(text, { what, label = `複製${what}`, variant, onCopy = () => {} }) {
  const block = h('pre', { tabindex: 0, role: 'group', 'aria-label': what ?? '要複製的文字', oncopy: onCopy }, text);
  async function copy(node) {
    try {
      await navigator.clipboard.writeText(text);
      onCopy();
      fill(node, icon('copy'), '已複製');
    } catch {
      // Refused, as on an address without https. Copying what is selected still works there.
      getSelection().selectAllChildren(block);
      if (document.execCommand('copy')) {
        getSelection().removeAllRanges();
        fill(node, icon('copy'), '已複製');
      } else fill(node, '已選取，請按 Ctrl+C');
    }
    setTimeout(() => fill(node, icon('copy'), label), 2400);
  }
  return h('div.copy', null, block, button(label, { icon: 'copy', small: true, variant, onclick: copy }));
}
