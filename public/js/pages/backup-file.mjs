// A backup as a file to take elsewhere: make it, try it out, or put it back.
import { button } from '../components.mjs';
import { saveFile } from '../files.mjs';
import { runAction, startOver } from '../overlay.mjs';
import { bringIn, giveUp, kindOf } from '../restore.mjs';
import { h } from '../ui.mjs';
import { importBackup } from './backup-import.mjs';
import { withBackupProgress } from './backup-progress.mjs';
import { backupFileLimit, whyNotBack } from './backup-size.mjs';
import { showTrial } from './backup-trial.mjs';
import { showRecordCheck } from './record-check.mjs';

const TEXT = {
  about: '匯出和還原只影響目前的紀元。其他紀元的居民、任務與紀錄各自保存。備份不含 AI 連線。',
  export: '匯出全部資料',
  savedAs: (file) => `已開始下載。請到瀏覽器的下載資料夾找「${file}」，確認後收在不會被清掉的地方。`,
  unsteady: '這次沒有存成。資料可能在匯出時變動，請先按「全部暫停」，匯出後再恢復運作。',
  file: (name, date, before) => `${name}-${before ? '匯入前的備份' : '備份'}-${date}.json`,
  import: '匯入備份',
  imported: '備份匯入好了。要讓 AI 再接上，到「連線」按「讓 AI 連進來」。',
  check: '檢查檔案',
  checkText: '試著還原一份備份，或檢查世界的紀錄檔。現在的資料照常使用。',
  notFile: '這個檔案打不開。請選「匯出全部資料」或世界頁「匯出紀錄檔」下載的檔案。',
  empty: '這個檔案沒有內容。請重新選擇備份。',
  ended: '這次試著還原已結束，請重新選擇備份。',
};

// The stream can end early when data changes during export. In that case it has no closing fingerprint.
const TRIES = 3;
const END = /"fingerprint":"[0-9a-f]{64}"\}$/;
const isWhole = async (file) => file !== null && END.test(await file.slice(-100).text());

function fileDate(before) {
  const now = new Date();
  const date = now.toLocaleDateString('sv');
  if (!before) return date;
  const time = now.toLocaleTimeString('sv').replaceAll(':', '-');
  return date + '_' + time + '-' + String(now.getMilliseconds()).padStart(3, '0');
}

function download(ctx, { before = false } = {}) {
  return withBackupProgress('下載備份', null, async ({ isStopped }) => {
    for (let attempt = 0; attempt < TRIES && !isStopped(); attempt += 1) {
      const file = await ctx.api.download('/aeon/export');
      if (await isWhole(file) && !isStopped()) {
        const name = TEXT.file(ctx.spaceName ?? ctx.overview?.aeon.name ?? '', fileDate(before), before);
        saveFile(name, file);
        return { file, name, about: TEXT.savedAs(name) };
      }
    }
    if (isStopped()) return null;
    throw new Error(TEXT.unsteady);
  }, { starting: '正在準備備份檔' });
}

const problemOf = (file, state, kind) => file.size === 0 ? TEXT.empty : whyNotBack(file.size, backupFileLimit(kind, state));

async function prepare(ctx, file, state, kind, about) {
  const problem = problemOf(file, state, kind);
  if (problem) {
    showRecordCheck({ kind: 'backup', ok: false, summary: problem, checks: [] }, { title: '這份備份放不回這裡', about });
    return null;
  }
  if (ctx.signal.aborted) return null;
  const found = await withBackupProgress('試著還原', about, (watch) => bringIn(ctx.api, file, { kind, ...watch }));
  if (!found) return null;
  if (ctx.signal.aborted) {
    if (found.stage === 'ready') void giveUp(ctx.api, found.id);
    return null;
  }
  if (found.stage === 'ready') return found;
  showTrial({ ok: false, reason: found.reason ?? TEXT.ended, untouched: true }, { about });
  return null;
}

// A completed check has already tried the backup beside the present data.
async function checkBackup(ctx, file, state, kind, about) {
  const ready = await prepare(ctx, file, state, kind, about);
  if (!ready) return;
  void giveUp(ctx.api, ready.id);
  showTrial({ ...ready, ok: true, untouched: true }, { about });
}

async function exportAll(ctx, state) {
  const saved = await download(ctx);
  if (!saved || ctx.signal.aborted) return;
  const { file, about } = saved;
  await checkBackup(ctx, file, state, await kindOf(file), about);
}

function fileButton(label, { icon, onpick }) {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': label,
    onchange: () => {
      const [file] = input.files;
      input.value = '';
      if (file) void runAction(open, () => onpick(file));
    },
  });
  const open = button(label, { icon, onclick: () => input.click() });
  return [open, input];
}

async function importAll(ctx, state, file) {
  const ready = await prepare(ctx, file, state, await kindOf(file), file.name);
  if (!ready) return;
  let imported = false;
  try {
    imported = await importBackup(ctx, ready, { file, state, saveBefore: () => download(ctx, { before: true }) });
  } finally {
    if (!imported) void giveUp(ctx.api, ready.id);
  }
  if (imported) startOver(TEXT.imported);
}

async function checkFile(ctx, state, file) {
  const kind = await kindOf(file);
  if (kind !== 'other') {
    await checkBackup(ctx, file, state, kind, file.name);
    return;
  }
  const problem = problemOf(file, state, kind);
  if (problem) {
    showRecordCheck({ kind: 'file', ok: false, summary: problem, checks: [] }, { title: TEXT.check, about: file.name });
    return;
  }
  const result = await ctx.api.post('/verify', file).catch((error) => {
    if (error.code === 'invalid_json') throw new Error(TEXT.notFile, { cause: error });
    throw error;
  });
  if (ctx.signal.aborted) return;
  if (result.kind === 'backup' && result.ok) await checkBackup(ctx, file, state, 'whole', file.name);
  else showRecordCheck(result, { title: TEXT.check, about: file.name });
}

export const filePart = (ctx, state) => [
  h('p.soft.small', null, TEXT.about),
  h('div.row', null,
    button(TEXT.export, { icon: 'download', onclick: (node) => runAction(node, () => exportAll(ctx, state)) }),
    fileButton(TEXT.import, { icon: 'upload', onpick: (file) => importAll(ctx, state, file) })),
  h('p.soft.small', null, TEXT.checkText),
  fileButton(TEXT.check, { icon: 'search', onpick: (file) => checkFile(ctx, state, file) }),
];
