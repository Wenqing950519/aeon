// The two memory tabs of a resident: what is remembered now, and every version before it.
import { sparkline } from '../charts.mjs';
import { button, emptyState, importanceBar, notice } from '../components.mjs';
import { numberField, openForm, selectField, textField } from '../forms.mjs';
import { confirmAction } from '../overlay.mjs';
import { formatDate, formatNumber, h, timeAgo } from '../ui.mjs';
import { MEMORY_KIND } from '../words.mjs';
import { pagerRow } from './paging.mjs';
import { sourceLink } from './resident-lessons.mjs';

const TEXT = {
  empty: '還沒有記憶。居民寫下的心得，你同意後會出現在這裡。', review: '審核心得', add: '加一條記憶', added: '已加進記憶。',
  count: (count, limit) => `記得 ${count} 條，最多 ${limit} 條。AI 替他做事時會帶著這些記憶。`,
  full: (limit) => `${limit} 條都滿了，新的心得會先等你審核，不會自動加進來。拿掉幾條，或交辦一次整理，就有位子。`, tidy: '交辦整理',
  edit: '改寫', editTitle: '改寫這條記憶', save: '存成新的一版', edited: '已存成新的一版。', text: '記得的事', kind: '種類', importance: '重要程度', importanceHelp: '1 到 10，越大越重要。記得的事很多時，AI 會先看重要的。',
  remove: '拿掉', removed: '拿掉了，可以放回來。', gone: '已經拿掉，之後做事不會再想起它。', putBack: '放回來', isBack: '放回來了。',
  versions: '記憶的變化', version: (seq) => `第 ${seq} 版`, now: '現在用的', items: (count) => `${count} 條`, growth: '每一版記得幾條',
  restore: '還原到這一版', restoreTitle: (seq) => `要還原到第 ${seq} 版嗎？`, restoreText: '記憶會變回那時候的樣子，之後加的和改的都不算。現在這一版也會留著，可以再換回來。', restored: '還原好了。',
  reset: '清空記憶重來', resetTitle: '要清空所有記憶嗎？', resetText: (name) => `${name}會忘記現在記得的事。舊的版本都還在，之後可以從「記憶的變化」還原。`, resetDone: '記憶清空了。',
  noted: (note) => `備註：${note}`, same: '內容沒有變', more: (count) => `另有 ${count} 條`, from: (text) => `原本是「${text}」`, adjusted: '調整了種類或重要程度',
};
const REASONS = { initial: '一開始', lesson: '新增心得', edit: '管理員修改', restore: '還原', reset: '清空重來' };
const CHANGES = { added: '新增', changed: '改寫', removed: '拿掉' };

// One memory at a time: whatever else was written meanwhile stays. `base` is the version on the screen, so a memory that
// somebody else has just reworded is not overwritten unseen.
const changeItem = (ctx, { resident, memory }, item, command, values) =>
  ctx.api.post(`/residents/${resident.id}/memory/${command}`, { ...values, id: item.id, base: memory.id });

function openMemoryForm(ctx, { item = {}, save, ...options }) {
  return openForm({
    ...options,
    fields: [
      textField({ name: 'text', label: TEXT.text, value: item.text, max: 500, lines: 4 }),
      selectField({ name: 'kind', label: TEXT.kind, value: item.kind, options: Object.entries(MEMORY_KIND).map(([value, label]) => ({ value, label })) }),
      numberField({ name: 'importance', label: TEXT.importance, help: TEXT.importanceHelp, value: item.importance ?? 5, min: 1, max: 10 }),
    ],
    onSubmit: async (values) => {
      await save(values);
      await ctx.refresh();
    },
  });
}

const addMemory = (ctx, { resident }) => openMemoryForm(ctx, { title: TEXT.add, action: TEXT.add, done: TEXT.added, save: (values) => ctx.api.post(`/residents/${resident.id}/memory/add`, values) });

const editMemory = (ctx, data, item) => openMemoryForm(ctx, { item, title: TEXT.editTitle, action: TEXT.save, done: TEXT.edited, save: (values) => changeItem(ctx, data, item, 'change', values) });

// What was taken out while this page is open: it stays in its place, with the button that brings it back. Later on that
// button is under 記憶的變化. From page to { memory id: { item, version_id } }.
const takenOut = new WeakMap();
const goneFrom = (ctx) => takenOut.get(ctx) ?? takenOut.set(ctx, new Map()).get(ctx);

const removeMemory = (ctx, data, item, node) => ctx.act(node, async () => {
  await changeItem(ctx, data, item, 'remove');
  goneFrom(ctx).set(item.id, { item, version_id: data.memory.id });
}, { done: TEXT.removed });

// version_id: one that still has it
const putBack = (ctx, resident, wanted, node) => ctx.act(node, () => ctx.api.post(`/residents/${resident.id}/memory/back`, wanted), { done: TEXT.isBack });

function memoryRow(ctx, data, { item, version_id: gone }) {
  const { resident, world_names: worldNames, isRetired } = data;
  const inOut = gone
    ? button(TEXT.putBack, { small: true, onclick: (node) => putBack(ctx, resident, { id: item.id, version_id: gone }, node) })
    : button(TEXT.remove, { small: true, variant: 'quiet', onclick: (node) => removeMemory(ctx, data, item, node) });
  inOut.dataset.focus = `memory-${item.id}`;
  return h(`li.memory-row${gone ? '.is-gone' : ''}`, null,
    h('span.small.soft', null, MEMORY_KIND[item.kind]),
    h('div', null, h('p.lesson-text', null, item.text), h('p.tiny.quiet', null, gone ? TEXT.gone : sourceLink(item.source, worldNames[item.source.world_id], resident.id))),
    importanceBar(item.importance),
    !isRetired && h('span.memory-actions', null, !gone && button(TEXT.edit, { small: true, variant: 'quiet', onclick: () => editMemory(ctx, data, item) }), inOut));
}

const memoryHead = () => h('div.memory-row.memory-head.tiny.quiet', { 'aria-hidden': true }, h('span', null, TEXT.kind), h('span', null, TEXT.text), h('span', null, TEXT.importance));

// The important ones first, then the older ones, so one that was taken out or put back is where it was.
const inOrder = (left, right) => right.item.importance - left.item.importance || (left.item.added ?? '').localeCompare(right.item.added ?? '');

export function memoryTab(ctx, data) {
  const { resident, memory, memory_limit: limit, counts, isRetired } = data;
  const add = !isRetired && button(TEXT.add, { icon: 'add', small: true, onclick: () => addMemory(ctx, data) });
  const here = new Set(memory.items.map(({ id }) => id));
  const rows = [...memory.items.map((item) => ({ item })), ...[...goneFrom(ctx).values()].filter(({ item }) => !here.has(item.id))];
  if (!rows.length) {
    return emptyState({ text: TEXT.empty, action: counts.lessons.pending ? button(TEXT.review, { href: `#/residents/${resident.id}?tab=lessons` }) : add });
  }
  return h('div.scroll', { 'data-scroll': 'memory' },
    memory.items.length >= limit && !isRetired && notice({ tone: 'amber', text: TEXT.full(limit), action: button(TEXT.tidy, { small: true, href: `#/tasks?new=tidy&resident=${resident.id}` }) }),
    memoryHead(),
    h('ul', null, rows.toSorted(inOrder).map((row) => memoryRow(ctx, data, row))),
    h('div.tab-foot.memory-foot', null, h('p.small.soft', null, TEXT.count(memory.items.length, limit)), add));
}

// ---- Versions ----

// before: what a reworded memory said earlier, or null when only its kind or importance changed
function changeLine({ kind, text, before }, action) {
  const detail = kind === 'changed' && (before === null ? TEXT.adjusted : TEXT.from(before));
  return h(`li.is-${kind}`, null, h('span', null, CHANGES[kind]), h('span', null, h('span.change-text', null, text), detail && h('span.quiet', null, `（${detail}）`), action));
}

// The first changes of a version, and how many there are. What it took out can come back, unless it is there already.
function changeList(ctx, { resident, memory, isRetired }, { parent_id: before, changes: { first, total } }) {
  if (!total) return h('p.small.quiet', null, TEXT.same);
  const rest = total - first.length;
  const isAway = ({ kind, id }) => kind === 'removed' && !memory.items.some((item) => item.id === id);
  const undo = ({ id }) => button(TEXT.putBack, { small: true, variant: 'quiet', onclick: (node) => putBack(ctx, resident, { id, version_id: before }, node) });
  return h('ul.changes', null, first.map((change) => changeLine(change, !isRetired && isAway(change) && undo(change))), rest > 0 && h('li', null, h('span'), h('span.quiet', null, TEXT.more(rest))));
}

async function restore(ctx, resident, { id, seq }, node) {
  if (!await confirmAction({ title: TEXT.restoreTitle(seq), text: TEXT.restoreText, action: TEXT.restore })) return;
  await ctx.act(node, () => ctx.api.post(`/residents/${resident.id}/memory/restore`, { version_id: id }), { done: TEXT.restored });
}

async function reset(ctx, resident, node) {
  if (!await confirmAction({ title: TEXT.resetTitle, text: TEXT.resetText(resident.name), action: TEXT.reset, danger: true })) return;
  await ctx.act(node, () => ctx.api.post(`/residents/${resident.id}/memory/reset`), { done: TEXT.resetDone });
}

function versionRow(ctx, data, version) {
  const { resident, isRetired } = data;
  const isCurrent = version.id === resident.head_version;
  return h(`li.version${isCurrent ? '.is-current' : ''}`, null,
    h('div.version-when', null, h('span.strong', null, TEXT.version(version.seq)), h('span.tiny.quiet', { title: formatDate(version.created_at) }, timeAgo(version.created_at))),
    h('div.stack.version-what', null,
      h('p', null, REASONS[version.reason], h('span.quiet.small', null, ` ${[TEXT.items(formatNumber(version.size)), version.note && TEXT.noted(version.note)].filter(Boolean).join('，')}`)),
      version.changes && changeList(ctx, data, version)),
    isCurrent && h('span.small.soft', null, TEXT.now),
    !isCurrent && !isRetired && button(TEXT.restore, { small: true, onclick: (node) => restore(ctx, resident, version, node) }));
}

// list: one page of the versions, with the sizes of the latest ones from old to new
export function versionsTab(ctx, data, list) {
  const { resident, memory, isRetired } = data;
  const growth = sparkline(list.sizes, { label: TEXT.growth, color: 'var(--resident)' });
  const canReset = !isRetired && memory.items.length > 0;
  return h('div.scroll', { 'data-scroll': 'versions' },
    (growth || canReset) && h('div.version-head', null,
      growth && [h('span.small.quiet', null, TEXT.growth), h('div.version-growth', null, growth)],
      canReset && h('span.push', null, button(TEXT.reset, { small: true, variant: 'danger', onclick: (node) => reset(ctx, resident, node) }))),
    h('ol', null, list.versions.map((version) => versionRow(ctx, data, version))),
    pagerRow(ctx, { name: 'from', label: TEXT.versions, list, shown: list.versions.length }));
}
