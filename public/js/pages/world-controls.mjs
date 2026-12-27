// What the admin can do with a world right now, and the dialogs behind it.
import { button, facts } from '../components.mjs';
import { saveFile } from '../files.mjs';
import { numberField, openForm } from '../forms.mjs';
import { confirmAction, menuButton, openDrawer, openOverlay, runAction, toast } from '../overlay.mjs';
import { formatDate, h } from '../ui.mjs';
import { isEpisode } from '../rounds.mjs';
import { WORLD_MODE } from '../words.mjs';
import { showRecordCheck } from './record-check.mjs';

const TEXT = {
  start: '開始', started: '世界開始了。',
  next: '開始下一回合', opened: '新的回合開始了。',
  settle: '結算這一回合', settled: '這一回合結算完成。',
  force: '把沒交的當作略過並結算', forceTitle: '不等沒交的居民了嗎？', forceAction: '略過並結算', forcedHost: '沒交的當作略過了，接著等主持人決定結果。',
  forceText: (names) => `還沒交的是${names}。這回合他們會被當作略過，活動紀錄會寫下這是管理員的決定。`,
  stopSteps: '讓沒做完的直接結束', stopTitle: '讓沒做完的居民直接結束嗎？', stopAction: '直接結束',
  stopText: (names) => `還沒做完的是${names}。他們會停在現在的進度，活動紀錄會寫下這是管理員的決定。`,
  pause: '暫停這個世界', paused: '世界暫停了。', resume: '恢復', resumed: '世界恢復進行。',
  raise: '提高回合上限', raised: '回合上限提高了，世界繼續進行。', raiseLabel: '新的回合上限', raiseHelp: (now) => `目前是 ${now} 回合。`,
  finish: '結束世界', finishTitle: '要結束這個世界嗎？', finishText: '結束後不能再開新的回合，還沒完成的任務會取消。紀錄會留著。', finished: '世界結束了。',
  demo: '示範代打一回合', demoSteps: '示範代打做完', notAi: '不是 AI', demoTitle: '用固定規則替還沒交的居民出招，不是 AI',
  demoDone: '示範代打做完了。', demoHeld: (count) => `示範代打做完了，還有 ${count} 件正由 AI 處理，要等它交。`,
  more: '更多', settings: '看世界的設定', settingsTitle: '這個世界的設定', check: '檢查紀錄',
  record: '匯出紀錄檔', download: '下載', downloaded: '紀錄檔下載好了。', fileName: (name) => `${name}-紀錄檔.json`, cancel: '取消', result: '看結果',
  recordText: '紀錄檔是全部的經過，用來檢查和保存。裡面也有居民之間的悄悄話，和只給某一位看的結果。',
  recordOthers: '要給別人看，請用「看結果」那一頁。它會寫清楚裡面有什麼，也能複製、列印。',
  template: '範本', purpose: '目的', guidelines: '守則', mode: '怎麼進行', memory: '記憶', frozen: '凍結在開始那一刻', fresh: '跟著居民更新', created: '開設時間',
};
const MAX_ROUNDS = 1000;
const EXTRA_ROUNDS = 5;

const post = (ctx, world, command, body) => ctx.api.post(`/worlds/${world.id}/${command}`, body);

// A button that sends one command and says what happened.
const command = (ctx, world, { label, path, done, ...options }) => button(label, { ...options, onclick: (node) => ctx.act(node, () => post(ctx, world, path), { done }) });

function forceButton(ctx, { world, people }) {
  const names = people.filter(({ round_status: status }) => ['waiting', 'working'].includes(status)).map(({ name }) => name).join('、');
  const words = isEpisode(world)
    ? { label: TEXT.stopSteps, title: TEXT.stopTitle, text: TEXT.stopText(names), action: TEXT.stopAction, done: TEXT.finished }
    : { label: TEXT.force, title: TEXT.forceTitle, text: TEXT.forceText(names), action: TEXT.forceAction, done: TEXT.settled };
  return button(words.label, {
    onclick: async (node) => {
      if (!await confirmAction({ ...words, danger: true })) return;
      const result = await ctx.act(node, () => post(ctx, world, 'settle', { force: true }));
      if (result) toast(result.world.round_status === 'hosting' ? TEXT.forcedHost : words.done);
    },
  });
}

function openRaiseForm(ctx, world) {
  const now = world.limits.max_rounds;
  return openForm({
    title: TEXT.raise, action: TEXT.raise, done: TEXT.raised, width: 420,
    fields: [numberField({ name: 'max_rounds', label: TEXT.raiseLabel, help: TEXT.raiseHelp(now), value: Math.min(MAX_ROUNDS, now + EXTRA_ROUNDS), min: world.round + 1, max: MAX_ROUNDS })],
    onSubmit: async (values) => { await post(ctx, world, 'resume', values); await ctx.refresh(); },
  });
}

function demoButton(ctx, world) {
  return button([isEpisode(world) ? TEXT.demoSteps : TEXT.demo, h('small.quiet', null, TEXT.notAi)], {
    title: TEXT.demoTitle,
    onclick: async (node) => {
      const result = await ctx.act(node, () => post(ctx, world, 'demo-round'));
      if (result) toast(result.still_waiting ? TEXT.demoHeld(result.still_waiting) : TEXT.demoDone);
    },
  });
}

const RUNNING_STEP = {
  collecting: (ctx, detail) => forceButton(ctx, detail),
  ready: (ctx, { world }) => command(ctx, world, { label: TEXT.settle, path: 'settle', done: TEXT.settled, variant: 'primary' }),
  hosting: () => null, // The board of a hosted world has the form for the host.
  idle: (ctx, { world }) => command(ctx, world, { label: TEXT.next, path: 'open-round', done: TEXT.opened, icon: 'next', variant: 'primary' }),
};

const CONTROLS = {
  draft: (ctx, { world }) => [command(ctx, world, { label: TEXT.start, path: 'start', done: TEXT.started, icon: 'start', variant: 'primary' })],
  running: (ctx, detail) => [
    command(ctx, detail.world, { label: TEXT.pause, path: 'pause', done: TEXT.paused, icon: 'pause' }),
    demoButton(ctx, detail.world),
    RUNNING_STEP[detail.world.round_status](ctx, detail),
  ],
  paused: (ctx, { world }) => [command(ctx, world, { label: TEXT.resume, path: 'resume', done: TEXT.resumed, icon: 'start', variant: 'primary' })],
  limit_reached: (ctx, { world }) => [button(TEXT.raise, { variant: 'primary', onclick: () => openRaiseForm(ctx, world) })],
  finished: () => [],
};

// ---- Behind 更多 ----

const readRecord = (ctx, world) => ctx.api.get(`/worlds/${world.id}/export`);

// The file holds what residents told each other in secret. Whoever takes it for the result to pass on learns that here.
const openRecord = (ctx, world) => openOverlay({
  title: TEXT.record, width: 460,
  body: h('div.stack', null, h('p', null, TEXT.recordText), h('p.soft', null, TEXT.recordOthers)),
  foot: ({ close }) => [
    button(TEXT.cancel, { onclick: close }), button(TEXT.result, { href: `#/worlds/${world.id}/report` }),
    button(TEXT.download, {
      icon: 'download', variant: 'primary',
      onclick: async (node) => {
        const isSaved = await runAction(node, async () => saveFile(TEXT.fileName(world.name), await readRecord(ctx, world)), { done: TEXT.downloaded });
        if (isSaved) close();
      },
    }),
  ],
});

const checkRecord = async (ctx, world) => showRecordCheck(await ctx.api.post('/verify', await readRecord(ctx, world)), { title: TEXT.check });

const openSettings = (world) => openDrawer({
  title: TEXT.settingsTitle,
  body: facts([
    [TEXT.template, world.template_name], [TEXT.purpose, h('span.prose', null, world.purpose)], [TEXT.guidelines, h('span.prose', null, world.guidelines)],
    !isEpisode(world) && [TEXT.mode, WORLD_MODE[world.mode]], [TEXT.memory, world.freeze_memory ? TEXT.frozen : TEXT.fresh], [TEXT.created, formatDate(world.created_at)],
  ]),
});

async function finishWorld(ctx, world, node) {
  if (await confirmAction({ title: TEXT.finishTitle, text: TEXT.finishText, action: TEXT.finish, danger: true })) {
    await ctx.act(node, () => post(ctx, world, 'finish'), { done: TEXT.finished });
  }
}

const menuItems = (ctx, world) => [
  { label: TEXT.settings, icon: 'settings', run: () => openSettings(world) },
  { label: TEXT.record, icon: 'download', run: () => openRecord(ctx, world) },
  { label: TEXT.check, icon: 'search', run: (node) => ctx.act(node, () => checkRecord(ctx, world)) },
  world.status !== 'finished' && { label: TEXT.finish, icon: 'retire', run: (node) => finishWorld(ctx, world, node) },
];

export const worldControls = (ctx, detail) => [
  menuButton(TEXT.more, () => menuItems(ctx, detail.world), { variant: 'quiet' }),
  ...CONTROLS[detail.world.status](ctx, detail),
];
