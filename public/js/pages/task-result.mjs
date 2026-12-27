// Where one task stands: who will come for it or holds it, how it was finished, what came back and what happens next.
import { describeAction, withNames } from '../activity.mjs';
import { button, emptyState, facts, importanceBar, mark, notice, panel, rows } from '../components.mjs';
import { openForm, pickField } from '../forms.mjs';
import { confirmAction } from '../overlay.mjs';
import { formatMoment, h } from '../ui.mjs';
import { MEMORY_KIND, TASK_KIND, TASK_STATUS, VIA, connectionName } from '../words.mjs';
import { cancelTask } from './task-form.mjs';
import { stepList } from './task-packet.mjs';
import { holdText, isDone, isHeld, isWaiting, viaOf, whoDoes } from './task-words.mjs';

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
  useTitle: (name) => `要用這份清單更新${name}的記憶嗎？`,
  useText: (count) => `照這份清單，更新後一共有 ${count} 條記憶。現在這一版會留著，可以隨時還原。`,
  keepLabel: (count) => `沒有寫進清單的 ${count} 條`, keepHelp: 'AI 看過這幾條，但沒有寫進清單，可能已經併進別條了。勾起來的會留下，沒勾的會拿掉。',
  chooseLine: (line) => `清單第 ${line} 條，記憶裡也改過了`, mine: '現在的記憶', theirs: '清單上寫的', takenOut: '已經改掉或拿掉了',
  words: (kind, importance) => `${MEMORY_KIND[kind]}，重要程度 ${importance}`,
  used: '記憶更新好了。', isUsed: '這份清單已經採用，寫進記憶了。', inUse: '這份清單和目前的記憶一樣。',
  leaving: (count) => `現在的記憶有 ${count} 條沒有寫進這份清單。更新時會列出來，讓你決定要不要留下。`,
  later: (count, list) => `有 ${count} 條是後來才加上或改過的，更新時會一起留下：${list}。`,
  conflicts: (count) => `有 ${count} 條記憶後來也改過了，和清單寫的不一樣。更新時會請你選要留哪一種。`,
  gone: (count, list) => `有 ${count} 條後來已經從記憶拿掉了：${list}。請看看上面的清單裡還有沒有寫到同樣的事。`,
  tooMany: (total, limit) => `更新後會有 ${total} 條，超過上限 ${limit} 條。請先到記憶裡拿掉幾條。`, seeMemory: '看目前的記憶',
  drop: '不採用', dropped: '沒有採用，記憶維持原樣。', isDropped: '你決定不採用這份清單，記憶維持原樣。改變主意的話，還是可以採用。',
  isReplaced: '你採用了另一份清單，所以沒有用到這一份。想改用這一份，還是可以更新。', notUsed: '這份清單沒有採用，居民的記憶維持原樣。',
  none: { cancelled: '這件任務取消了，沒有交回內容。', skipped: '時間到了沒有人交，這回合當作先不動。' },
  next: {
    waiting: (names) => `還有 ${names.length} 位居民沒交：${names.join('、')}。`, pasteNext: '貼下一位的',
    host: '大家都交了，輪到主持人決定結果。', pasteHost: '貼主持任務',
    ready: '大家都交了，等你結算這一回合。', idle: '這一回合結算好了，等你開下一回合。',
    moved: (round) => `這一回合結算好了，世界進行到第 ${round} 回合。`,
    finished: '所有居民都做完了，這個世界已經結束。', limit_reached: '這一回合結算好了，世界的回合數也用完了。',
  },
};

// ---- What came back ----

const block = (label, content) => h('section.task-block', null, h('h3', null, label), content);
const prose = (text) => h('p.prose', null, text);

const wording = (label, item) => h('div.stack', null, label && h('span.small.soft', null, label),
  h('span', null, item?.text ?? TEXT.takenOut), item && h('span.small.quiet', null, TEXT.words(item.kind, item.importance)));

// What would be lost, and one question for each line that says something else than what was changed meanwhile. What the
// list leaves out goes at first: bringing several into one is what tidying is about. What was changed counts at first.
function chooseMemory(ctx, { task, resident, tidy: { base, total, leaving, conflicts } }) {
  openForm({
    title: TEXT.useTitle(resident.name), action: TEXT.useMemory(resident.name), done: TEXT.used, width: 560,
    fields: [
      h('p.soft', null, TEXT.useText(total)),
      leaving.length > 0 && pickField({
        name: 'keep', multiple: true, label: TEXT.keepLabel(leaving.length), help: TEXT.keepHelp,
        options: leaving.map((item) => ({ value: item.id, content: wording(null, item) })),
      }),
      ...conflicts.map(({ line, now, tidied }) => pickField({
        name: `line-${line}`, label: TEXT.chooseLine(line), value: 'mine',
        options: [{ value: 'mine', content: wording(TEXT.mine, now) }, { value: 'list', content: wording(TEXT.theirs, tidied) }],
      })),
    ],
    onSubmit: async ({ keep = [], ...values }) => {
      const lines = conflicts.map(({ line }) => line).filter((line) => values[`line-${line}`] === 'list');
      await ctx.api.post(`/tasks/${task.id}/review`, { decision: 'use', expected_head_version: base, from_list: lines, keep });
      await ctx.refresh();
    },
  });
}

async function useMemory(ctx, pressed, data) {
  const { task, resident, tidy } = data;
  if (tidy.leaving.length + tidy.conflicts.length > 0) {
    chooseMemory(ctx, data);
    return;
  }
  const agreed = await confirmAction({ title: TEXT.useTitle(resident.name), text: TEXT.useText(tidy.total), action: TEXT.useMemory(resident.name) });
  if (agreed) await ctx.act(pressed, () => ctx.api.post(`/tasks/${task.id}/review`, { decision: 'use', expected_head_version: tidy.base }), { done: TEXT.used });
}

const dropMemory = (ctx, pressed, { task }) => ctx.act(pressed, () => ctx.api.post(`/tasks/${task.id}/review`, { decision: 'drop' }), { done: TEXT.dropped });

const quoted = (items) => items.map(({ text }) => `「${text}」`).join('、');

// What happened to the memory while the AI was tidying it, so the admin decides with open eyes.
const memoryNotes = ({ state, in_use: inUse, leaving, conflicts, later, gone, total, limit, fits }) => [
  state === 'dropped' && TEXT.isDropped,
  state === 'replaced' && TEXT.isReplaced,
  inUse && TEXT.inUse,
  leaving.length > 0 && TEXT.leaving(leaving.length),
  conflicts.length > 0 && TEXT.conflicts(conflicts.length),
  later.length > 0 && TEXT.later(later.length, quoted(later)),
  gone.length > 0 && TEXT.gone(gone.length, quoted(gone)),
  !fits && TEXT.tooMany(total, limit),
].filter(Boolean).map((text) => h('p.soft.small', null, text));

function newMemory(ctx, data) {
  const { task: { resident_id: id, result: { report } }, resident, tidy } = data;
  const list = rows(report.memory_items.map(({ text, kind, importance }) => h('div.row', null, h('span.grow', null, text), h('span.quiet.small', null, MEMORY_KIND[kind]), importanceBar(importance))), { tight: true });
  if (!resident || !tidy) return list;
  const seeMemory = button(TEXT.seeMemory, { href: `#/residents/${id}` });
  if (tidy.state === 'used') return [list, h('p.soft.small', null, TEXT.isUsed), seeMemory];
  return [list, memoryNotes(tidy), h('div.row', null,
    tidy.fits && button(TEXT.useMemory(resident.name), { variant: 'primary', onclick: (pressed) => useMemory(ctx, pressed, data) }),
    tidy.state === 'pending' && button(TEXT.drop, { onclick: (pressed) => dropMemory(ctx, pressed, data) }),
    seeMemory)];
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
  return [[TEXT.held, connectionName(label)], [TEXT.tool, client], [TEXT.model, model], [TEXT.hold, holdText(task.minutes)]];
}

function doneFacts({ task }) {
  const via = viaOf(task);
  const { label, client, model } = task.done_by ?? {};
  return [
    [TEXT.via, VIA[via]],
    via === 'ai' && [TEXT.key, connectionName(label)],
    via === 'ai' && [TEXT.tool, client],
    via === 'ai' && [TEXT.model, model],
    via === 'paste' && [TEXT.answeredBy, client],
    [TEXT.finished, formatMoment(task.updated_at)],
  ];
}

// A waiting task says who will do it. The room below belongs to the three steps with a chat AI.
function waitingLine(ctx, data) {
  const { task, helpers } = data;
  return h('div.task-state', null,
    h('div.row-wide', null,
      h('div.row', null, mark(TASK_STATUS.open), h('span.quiet.small', null, TASK_KIND[task.kind], TEXT.since(formatMoment(task.created_at)), task.expiries > 0 && TEXT.wasReturned(task.expiries))),
      cancelButton(ctx, task)),
    pausedNotice(data) ?? whoDoes(helpers, { world: task.world_id }));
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
