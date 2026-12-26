// The two memory tabs of a resident: what is remembered now, and every version before it.
import { sparkline } from '../charts.mjs';
import { button, emptyState, iconButton, importanceBar, notice } from '../components.mjs';
import { numberField, openForm, selectField, textField } from '../forms.mjs';
import { confirmAction } from '../overlay.mjs';
import { formatDate, formatNumber, h, timeAgo } from '../ui.mjs';
import { MEMORY_KIND } from '../words.mjs';
import { describeSource } from './resident-lessons.mjs';

const TEXT = {
  empty: '還沒有記憶。居民寫下的心得，你同意後會出現在這裡。', review: '審核心得', add: '加一條記憶', added: '已加進記憶。',
  full: '記憶滿了，自動通過的心得會改成等你審核。', tidy: '交辦整理',
  edit: '改寫', editTitle: '改寫這條記憶', save: '存成新的一版', edited: '已存成新的一版。', text: '記得的事', kind: '種類', importance: '重要程度', importanceHelp: '1 到 10，越大越重要。',
  remove: '拿掉', removeTitle: '要拿掉這條記憶嗎？', removeAction: '拿掉這條', removed: '已拿掉，舊的版本還留著。',
  gone: '這條記憶已經不在了，請關掉這個視窗再看一次。',
  version: (seq) => `第 ${seq} 版`, now: '現在用的', items: (count) => `${count} 條`, growth: '每一版記得幾條',
  restore: '還原到這一版', restoreTitle: (seq) => `要還原到第 ${seq} 版嗎？`, restoreText: '會多存一版，內容和那一版相同。現在這一版也會留著。', restored: '已還原。',
  reset: '清空記憶重來', resetTitle: '要清空所有記憶嗎？', resetText: (name) => `${name}會忘記現在記得的事。舊的版本都還在，之後可以還原。`, resetDone: '記憶清空了。',
  noted: (note) => `備註：${note}`, same: '內容沒有變', more: (count) => `另有 ${count} 條`, from: (text) => `原本是「${text}」`, adjusted: '調整了種類或重要程度',
};
const REASONS = { initial: '一開始', lesson: '新增心得', edit: '管理員修改', restore: '還原', reset: '清空重來' };
const CHANGES = { added: '新增', changed: '改寫', removed: '拿掉' };
const SHOWN_CHANGES = 3;

// Always starts from the latest memory, so a lesson approved a moment ago is never lost.
async function changeItems(ctx, residentId, change) {
  const { memory } = await ctx.api.get(`/residents/${residentId}`);
  await ctx.api.post(`/residents/${residentId}/memory/edit`, { items: change(memory.items) });
}

function openMemoryForm(ctx, { item = {}, change, resident, ...options }) {
  return openForm({
    ...options,
    fields: [
      textField({ name: 'text', label: TEXT.text, value: item.text, max: 500, lines: 4 }),
      selectField({ name: 'kind', label: TEXT.kind, value: item.kind, options: Object.entries(MEMORY_KIND).map(([value, label]) => ({ value, label })) }),
      numberField({ name: 'importance', label: TEXT.importance, help: TEXT.importanceHelp, value: item.importance ?? 5, min: 1, max: 10 }),
    ],
    onSubmit: async (values) => {
      await changeItems(ctx, resident.id, (items) => change(items, values));
      await ctx.refresh();
    },
  });
}

const addMemory = (ctx, resident) => openMemoryForm(ctx, { resident, title: TEXT.add, action: TEXT.add, done: TEXT.added, change: (items, values) => [...items, values] });

const editMemory = (ctx, resident, item) => openMemoryForm(ctx, {
  resident, item, title: TEXT.editTitle, action: TEXT.save, done: TEXT.edited,
  change(items, values) {
    if (!items.some(({ id }) => id === item.id)) throw new Error(TEXT.gone);
    return items.map((entry) => (entry.id === item.id ? { ...entry, ...values } : entry));
  },
});

async function removeMemory(ctx, resident, item, node) {
  if (!await confirmAction({ title: TEXT.removeTitle, text: item.text, action: TEXT.removeAction, danger: true })) return;
  await ctx.act(node, () => changeItems(ctx, resident.id, (items) => items.filter(({ id }) => id !== item.id)), { done: TEXT.removed });
}

const memoryRow = (ctx, { resident, worldNames, isRetired }, item) => h('li.memory-row', null,
  h('span.small.soft', null, MEMORY_KIND[item.kind]),
  h('div', null, h('p.lesson-text', null, item.text), h('p.tiny.quiet', null, describeSource(item.source, worldNames[item.source.world_id]))),
  importanceBar(item.importance),
  !isRetired && h('span.row', null,
    iconButton('edit', TEXT.edit, { small: true, onclick: () => editMemory(ctx, resident, item) }),
    iconButton('close', TEXT.remove, { small: true, onclick: (node) => removeMemory(ctx, resident, item, node) })));

export function memoryTab(ctx, data) {
  const { resident, memory, memory_limit: limit, pending, isRetired } = data;
  const add = !isRetired && button(TEXT.add, { icon: 'add', small: true, onclick: () => addMemory(ctx, resident) });
  if (!memory.items.length) {
    return emptyState({ text: TEXT.empty, action: pending.length ? button(TEXT.review, { href: `#/residents/${resident.id}?tab=lessons` }) : add });
  }
  return h('div.scroll', { 'data-scroll': 'memory' },
    memory.items.length >= limit && !isRetired && notice({ tone: 'amber', text: TEXT.full, action: button(TEXT.tidy, { small: true, href: `#/tasks?new=tidy&resident=${resident.id}` }) }),
    h('ul', null, memory.items.toSorted((left, right) => right.importance - left.importance).map((item) => memoryRow(ctx, data, item))),
    h('p.tab-foot', null, add));
}

// ---- Versions ----

const isSame = (left, right) => ['text', 'kind', 'importance'].every((field) => left[field] === right[field]);

// What this version added, changed and dropped compared with the one before it.
function compare(items, earlier) {
  const before = new Map(earlier.map((item) => [item.id, item]));
  const kept = new Set(items.map(({ id }) => id));
  const touched = items.flatMap((item) => {
    const old = before.get(item.id);
    if (!old) return [{ kind: 'added', text: item.text }];
    if (isSame(old, item)) return [];
    return [{ kind: 'changed', text: item.text, detail: old.text === item.text ? TEXT.adjusted : TEXT.from(old.text) }];
  });
  return [...touched, ...earlier.filter(({ id }) => !kept.has(id)).map(({ text }) => ({ kind: 'removed', text }))];
}

function changeList(changes) {
  if (!changes.length) return h('p.small.quiet', null, TEXT.same);
  const rest = changes.length - SHOWN_CHANGES;
  return h('ul.changes', null,
    changes.slice(0, SHOWN_CHANGES).map(({ kind, text, detail }) => h(`li.is-${kind}`, null, h('span', null, CHANGES[kind]), h('span', null, text, detail && h('span.quiet', null, `（${detail}）`)))),
    rest > 0 && h('li', null, h('span'), h('span.quiet', null, TEXT.more(rest))));
}

async function restore(ctx, resident, { id, seq }, node) {
  if (!await confirmAction({ title: TEXT.restoreTitle(seq), text: TEXT.restoreText, action: TEXT.restore })) return;
  await ctx.act(node, () => ctx.api.post(`/residents/${resident.id}/memory/restore`, { version_id: id }), { done: TEXT.restored });
}

async function reset(ctx, resident, node) {
  if (!await confirmAction({ title: TEXT.resetTitle, text: TEXT.resetText(resident.name), action: TEXT.reset, danger: true })) return;
  await ctx.act(node, () => ctx.api.post(`/residents/${resident.id}/memory/reset`), { done: TEXT.resetDone });
}

function versionRow(ctx, { resident, isRetired }, version, earlier) {
  const isCurrent = version.id === resident.head_version;
  return h(`li.version${isCurrent ? '.is-current' : ''}`, null,
    h('div.version-when', null, h('span.strong', null, TEXT.version(version.seq)), h('span.tiny.quiet', { title: formatDate(version.created_at) }, timeAgo(version.created_at))),
    h('div.stack.version-what', null,
      h('p', null, REASONS[version.reason], h('span.quiet.small', null, ` ${[TEXT.items(formatNumber(version.items.length)), version.note && TEXT.noted(version.note)].filter(Boolean).join('，')}`)),
      earlier && changeList(compare(version.items, earlier.items))),
    isCurrent && h('span.small.soft', null, TEXT.now),
    !isCurrent && !isRetired && button(TEXT.restore, { small: true, onclick: (node) => restore(ctx, resident, version, node) }));
}

export function versionsTab(ctx, data) {
  const { resident, memory, versions, isRetired } = data;
  const growth = sparkline(versions.map(({ items }) => items.length).toReversed(), { label: TEXT.growth, color: 'var(--resident)' });
  const canReset = !isRetired && memory.items.length > 0;
  return h('div.scroll', { 'data-scroll': 'versions' },
    (growth || canReset) && h('div.version-head', null,
      growth && [h('span.small.quiet', null, TEXT.growth), h('div.version-growth', null, growth)],
      canReset && h('span.push', null, button(TEXT.reset, { small: true, variant: 'danger', onclick: (node) => reset(ctx, resident, node) }))),
    h('ol', null, versions.map((version, index) => versionRow(ctx, data, version, versions[index + 1]))));
}
