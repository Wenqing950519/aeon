// 備份, a part of the settings page: the copies AEON keeps by itself on somebody's own computer. The file to take
// elsewhere is in backup-file.mjs.
import { button, rows } from '../components.mjs';
import { confirmAction, openOverlay, runAction, startOver } from '../overlay.mjs';
import { formatDate, formatNumber, h } from '../ui.mjs';
import { filePart } from './backup-file.mjs';
import { formatSize } from './backup-size.mjs';
import { holds, showTrial, tryButton, whichClose } from './backup-trial.mjs';
import { showRecordCheck } from './record-check.mjs';

const TEXT = {
  auto: '紀元每天自動存一份在這台電腦上，存的時候會檢查是不是完整。',
  latest: (at, reason) => `最近一份是 ${formatDate(at)}，${reason}。`,
  noneYet: '有了資料之後，就會存第一份。',
  online: '放在公開網址的紀元，會自動留著過去 30 天的內容。需要回到之前的資料時，請找架設紀元的人，做法寫在部署說明。',
  see: '看存過的備份',
  make: '現在存一份',
  made: '存好了', isWhole: '檢查過，這一份是完整的。',
  madeAt: ({ made_at: at, size }, folder) => `${formatDate(at)} 存的，${formatSize(size)}，放在 ${folder}。`,
  copies: '存過的備份',
  reasons: { daily: '每天自動存的', 'by-hand': '你自己按的', 'before-update': '更新紀元之前存的', 'before-replace': '換掉資料之前存的' },
  kept: ({ kept, folder }, total) => `每天自動存的留最近 ${kept.daily} 份，你自己按的留最近 ${kept['by-hand']} 份，其他的各留最近 ${kept['before-update']} 份，更舊的會自動刪掉。現在一共用了 ${formatSize(total)}，檔案放在 ${folder}。`,
  tryFirst: '試著還原，不影響現在的資料', tryShort: '試試看',
  sameKeys: '現在的 AI 連線照樣能用，不用重新建立。',
  lostKeys: '因為它們專用的居民或世界，不在這一份裡。其他的連線不受影響。',
  putBack: '放回這一份',
  putBackTitle: (at) => `要回到 ${formatDate(at)} 的資料嗎？`,
  movedOn: '你剛才看的時候，紀元裡又有新的活動，所以還沒有放回。下面是重新算過的。AI 一直在做事的話，可以先按右上角的「全部暫停」。',
  putBackText: (tried, now) => [
    `剛剛試過，放得回來，裡面有 ${holds(tried.contents)}。`,
    `現在有 ${holds(now)}。${tried.newer ? `那之後的 ${formatNumber(tried.newer)} 筆活動紀錄，還有改過的設定，都會不見。` : '那之後沒有新的活動紀錄。'}`,
    '動手之前會先把現在的資料存一份。後悔的話，回到這裡放回「換掉資料之前存的」那一份就好。',
    whichClose(tried) ? whichClose(tried) + TEXT.lostKeys : TEXT.sameKeys,
  ],
  putBackDone: (at) => `已經回到 ${formatDate(at)} 的資料。`,
};

const aboutCopy = (copy) => `${formatDate(copy.made_at)}，${TEXT.reasons[copy.reason]}`;
const tryCopy = ({ api }, { name }) => api.post('/aeon/copies/try', { name });
const trialNotes = (tried) => [whichClose(tried) ? { status: 'skipped', message: TEXT.lostKeys } : { status: 'passed', message: TEXT.sameKeys }];

// AEON refuses when something happened since the trial.
const goBack = (ctx, { name }, { seen }) => ctx.api.post('/aeon/copies/restore', { name, seen }).catch((error) => {
  if (error.code === 'data_moved_on') return { hasMovedOn: true };
  throw error;
});

// Tried out first, so nobody agrees to something that then does not work, and everybody reads what it costs. When that is
// not true any more once they agree, they read what it costs by now.
async function putBack(ctx, copy, node, { isAgain = false } = {}) {
  const tried = await runAction(node, () => tryCopy(ctx, copy));
  if (!tried) return;
  if (!tried.ok) {
    showTrial(tried, { about: aboutCopy(copy) });
    return;
  }
  const { counts } = await ctx.readOverview();
  if (!await confirmAction({ title: TEXT.putBackTitle(copy.made_at), text: [isAgain && TEXT.movedOn, ...TEXT.putBackText(tried, counts)], action: TEXT.putBack, danger: true })) return;
  const answer = await ctx.act(node, () => goBack(ctx, copy, tried));
  if (answer?.hasMovedOn) await putBack(ctx, copy, node, { isAgain: true });
  else if (answer) startOver(TEXT.putBackDone(copy.made_at));
}

const copyRow = (ctx, copy) => h('li.row-wide.copy-row', null,
  h('div.stack-tight', null,
    h('strong', null, formatDate(copy.made_at)),
    h('p.small.quiet', null, [TEXT.reasons[copy.reason], holds(copy), formatSize(copy.size)].join('・'))),
  h('div.row', null,
    tryButton(() => tryCopy(ctx, copy), { label: TEXT.tryShort, small: true, about: aboutCopy(copy), notes: trialNotes }),
    button(TEXT.putBack, { small: true, onclick: (node) => putBack(ctx, copy, node) })));

function showCopies(ctx, state) {
  const total = state.copies.reduce((sum, { size }) => sum + size, 0);
  openOverlay({
    title: TEXT.copies, width: 600,
    body: h('div.stack', null, rows(state.copies.map((copy) => copyRow(ctx, copy))), h('p.small.quiet', null, TEXT.kept(state, total))),
  });
}

async function makeOne(ctx, node) {
  const state = await ctx.act(node, () => ctx.api.post('/aeon/copies'));
  if (!state) return;
  const [copy] = state.copies;
  showRecordCheck({ kind: 'backup', ok: true, summary: TEXT.isWhole, checks: [] }, {
    title: TEXT.made, about: TEXT.madeAt(copy, state.folder),
    action: (close) => tryButton(() => tryCopy(ctx, copy), { label: TEXT.tryFirst, about: aboutCopy(copy), notes: trialNotes, onStart: close }),
  });
}

function copiesPart(ctx, state) {
  if (!state.automatic) return h('p.soft.small', null, TEXT.online);
  const [latest] = state.copies;
  return [
    h('p.soft.small', null, TEXT.auto, latest ? TEXT.latest(latest.made_at, TEXT.reasons[latest.reason]) : TEXT.noneYet),
    h('div.row', null,
      button(TEXT.make, { onclick: (node) => makeOne(ctx, node) }),
      latest && button(TEXT.see, { onclick: () => showCopies(ctx, state) })),
  ];
}

export const backupBlock = (ctx) => ctx.live({
  selector: 'div.settings-block',
  load: () => ctx.api.get('/aeon/copies'),
  draw: (state) => [copiesPart(ctx, state), filePart(ctx, state)],
});
