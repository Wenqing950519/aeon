// Where one task stands: who holds it, how it was finished, what came back and what happens next.
import { describeAction, withNames } from '../activity.mjs';
import { button, emptyState, facts, importanceBar, mark, notice, panel, rows } from '../components.mjs';
import { confirmAction } from '../overlay.mjs';
import { formatMoment, h } from '../ui.mjs';
import { MEMORY_KIND, TASK_KIND, TASK_STATUS, VIA } from '../words.mjs';
import { cancelTask } from './task-form.mjs';
import { stepList } from './task-packet.mjs';
import { holdText, isDone, isHeld, isWaiting, viaOf } from './task-words.mjs';

const TEXT = {
  title: '目前狀態', result: '交回的內容',
  status: '狀態', kind: '種類', held: '誰在做', tool: '工具', model: '模型', hold: '保留時間', returned: '超過時間被放回', times: (count) => `${count} 次`,
  via: '怎麼完成', key: '連線', answeredBy: '哪個 AI', finished: '完成時間', created: '建立時間', since: (at) => `，${at} 建立`, wasReturned: (count) => `，被放回 ${count} 次`,
  cancel: '取消任務',
  paused: { aeon: '紀元暫停中，恢復之後才能交回答案。', world: '這個世界暫停中，恢復之後才能交回答案。' },
  openWorld: '打開世界',
  decision: '決定', steps: '做過的步驟', public: '大家看得到的結果', private: '只有本人知道', notes: '世界筆記', flags: '給管理員的提醒',
  summary: '摘要', content: '詳細內容', memory: '整理後的記憶',
  useMemory: (name) => `更新${name}的記憶`,
  useTitle: (name) => `要用這份清單取代${name}的記憶嗎？`,
  useText: (count) => `目前的記憶會換成這 ${count} 條。舊的那一版會留著，可以隨時還原。`,
  used: '記憶更新好了。', inUse: '這份清單已經是目前的記憶。',
  changed: '交回之後，記憶又改過了。用這份清單會蓋掉後來的改動。',
  drop: '不用這份清單', dropTitle: '不用這份清單嗎？', dropText: (name) => `${name}的記憶會維持原樣，這件任務會標成已取消。`, dropped: '沒有採用，記憶維持原樣。', notUsed: '這份清單沒有採用，居民的記憶維持原樣。',
  none: { cancelled: '這件任務取消了，沒有交回內容。', skipped: '時間到了沒有人交，這回合當作先不動。' },
  next: {
    waiting: (names) => `還有 ${names.length} 位居民沒交：${names.join('、')}。`, pasteNext: '轉貼下一位',
    host: '大家都交了，輪到主持人決定結果。', pasteHost: '轉貼主持任務',
    ready: '大家都交了，等你結算這一回合。', idle: '這一回合結算好了，等你開下一回合。',
    moved: (round) => `這一回合結算好了，世界進行到第 ${round} 回合。`,
    finished: '所有居民都做完了，這個世界已經結束。', limit_reached: '這一回合結算好了，世界的回合數也用完了。',
  },
};

// ---- What came back ----

const block = (label, content) => h('section.task-block', null, h('h3', null, label), content);
const prose = (text) => h('p.prose', null, text);

async function useMemory(ctx, pressed, { task, resident }) {
  const items = task.result.report.memory_items;
  const agreed = await confirmAction({ title: TEXT.useTitle(resident.name), text: TEXT.useText(items.length), action: TEXT.useMemory(resident.name) });
  if (agreed) await ctx.act(pressed, () => ctx.api.post(`/residents/${task.resident_id}/memory/edit`, { items: items.map(({ text, kind, importance }) => ({ text, kind, importance })) }), { done: TEXT.used });
}

async function dropMemory(ctx, pressed, { task, resident }) {
  const agreed = await confirmAction({ title: TEXT.dropTitle, text: TEXT.dropText(resident.name), action: TEXT.drop });
  if (agreed) await ctx.act(pressed, () => ctx.api.post(`/tasks/${task.id}/cancel`), { done: TEXT.dropped });
}

function newMemory(ctx, data) {
  const { task: { result: { report } }, resident, needsAdmin } = data;
  const list = rows(report.memory_items.map(({ text, kind, importance }) => h('div.row', null, h('span.grow', null, text), h('span.quiet.small', null, MEMORY_KIND[kind]), importanceBar(importance))), { tight: true });
  if (!resident) return list;
  const inUse = JSON.stringify(report.memory_items.map(({ text }) => text)) === JSON.stringify(resident.head);
  if (inUse) return [list, h('p.quiet.small', null, TEXT.inUse)];
  return [list, !needsAdmin && h('p.quiet.small', null, TEXT.changed), h('div.row', null,
    button(TEXT.useMemory(resident.name), { variant: 'primary', onclick: (pressed) => useMemory(ctx, pressed, data) }),
    needsAdmin && button(TEXT.drop, { onclick: (pressed) => dropMemory(ctx, pressed, data) }))];
}

function rulingBlocks({ public: shown, private: secrets = {}, notes, flags = [] }, names) {
  return [
    block(TEXT.public, prose(withNames(shown, names))),
    Object.keys(secrets).length > 0 && block(TEXT.private, facts(Object.entries(secrets).map(([code, text]) => [names[code], withNames(text, names)]))),
    notes && block(TEXT.notes, prose(withNames(notes, names))),
    flags.length > 0 && block(TEXT.flags, prose(flags.join('\n'))),
  ];
}

function resultBlocks(ctx, data) {
  const { task, names } = data;
  const { action, steps, ruling, report } = task.result ?? {};
  if (task.status === 'cancelled' && report) return emptyState({ text: TEXT.notUsed });
  if (task.status in TEXT.none) return emptyState({ text: TEXT.none[task.status] });
  if (steps) return block(TEXT.steps, stepList(steps, names));
  if (action) return block(TEXT.decision, prose(describeAction(action, names)));
  if (ruling) return rulingBlocks(ruling, names);
  return [
    block(TEXT.summary, prose(report.summary)),
    report.memory_items && block(TEXT.memory, newMemory(ctx, data)),
    report.content && block(TEXT.content, prose(report.content)),
  ];
}

// ---- What happens next in the world ----

function nextStep({ task, world, waiting }) {
  const words = TEXT.next;
  const toWorld = { label: TEXT.openWorld, href: `#/worlds/${world.id}` };
  const free = waiting.find(isWaiting);
  const paste = (label) => (free ? { label, href: `#/tasks/${free.id}` } : toWorld);
  if (world.round !== task.round) return { text: words.moved(world.round), ...paste(words.pasteNext) };
  if (waiting.some(({ kind }) => kind === 'host')) return { text: words.host, ...paste(words.pasteHost) };
  if (waiting.length) return { text: words.waiting(waiting.map(({ resident_name: name }) => name)), ...paste(words.pasteNext) };
  if (world.status in words) return { text: words[world.status], ...toWorld };
  return { text: words[world.round_status] ?? words.idle, ...toWorld };
}

function pausedNotice({ task, world, aeonPaused }) {
  if (isDone(task) || !(aeonPaused || world?.status === 'paused')) return null;
  return notice({ tone: 'amber', text: aeonPaused ? TEXT.paused.aeon : TEXT.paused.world });
}

function nextNotice(data) {
  if (!data.world || !isDone(data.task)) return null;
  const { text, label, href } = nextStep(data);
  return notice({ text, action: button(label, { small: true, href }) });
}

// ---- Who has it, who did it ----

function heldFacts({ task }) {
  const { label, client, model } = task.held_by;
  return [[TEXT.held, label], [TEXT.tool, client], [TEXT.model, model], [TEXT.hold, holdText(task.minutes)]];
}

function doneFacts({ task }) {
  const via = viaOf(task);
  const { label, client, model } = task.done_by ?? {};
  return [
    [TEXT.via, VIA[via]],
    via === 'ai' && [TEXT.key, label],
    via === 'ai' && [TEXT.tool, client],
    via === 'ai' && [TEXT.model, model],
    via === 'paste' && [TEXT.answeredBy, client],
    [TEXT.finished, formatMoment(task.updated_at)],
  ];
}

// A waiting task needs one line; the room below belongs to the manual relay.
function waitingLine(ctx, data) {
  const { task } = data;
  return h('div.task-state', null,
    h('div.row-wide', null,
      h('div.row', null, mark(TASK_STATUS.open), h('span.quiet.small', null, TASK_KIND[task.kind], TEXT.since(formatMoment(task.created_at)), task.expiries > 0 && TEXT.wasReturned(task.expiries))),
      cancelButton(ctx, task)),
    pausedNotice(data));
}

const cancelButton = (ctx, task) => task.kind === 'assignment' && button(TEXT.cancel, { small: true, variant: 'danger', onclick: (pressed) => cancelTask(ctx, pressed, task) });

export function statePanel(ctx, data) {
  const { task } = data;
  if (isWaiting(task)) return waitingLine(ctx, data);
  const status = panel({
    title: TEXT.title,
    tools: isHeld(task) ? [cancelButton(ctx, task)].filter(Boolean) : [],
    body: h('div.task-state', null, facts([
      [TEXT.status, mark(TASK_STATUS[task.status])],
      [TEXT.kind, TASK_KIND[task.kind]],
      ...(isHeld(task) ? heldFacts(data) : []),
      ...(isDone(task) ? doneFacts(data) : [[TEXT.created, formatMoment(task.created_at)]]),
      task.expiries > 0 && [TEXT.returned, TEXT.times(task.expiries)],
    ]), pausedNotice(data), nextNotice(data)),
  });
  return h('div.task-side', null, status, !isHeld(task) && panel({ title: TEXT.result, scroll: true, body: h('div.task-result', null, resultBlocks(ctx, data)) }));
}
