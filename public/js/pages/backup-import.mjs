import { confirmAction } from '../overlay.mjs';
import { clearUp, kindOf, putBack, readPreview } from '../restore.mjs';
import { formatDate, formatNumber } from '../ui.mjs';
import { withBackupProgress } from './backup-progress.mjs';
import { backupFileLimit, whyNotBack } from './backup-size.mjs';
import { holds } from './backup-trial.mjs';
import { showRecordCheck } from './record-check.mjs';

const TEXT = {
  title: '要用這份備份取代現在的資料嗎？',
  fresh: '匯入這份備份',
  replaces: '取代現在的資料',
  download: '下載目前的備份',
  keep: '已留存備份，取代現在的資料',
  madeAt: ({ exported_at: at, contents }) => `這份備份試過了，放得回來。它是 ${formatDate(at)} 匯出的，有 ${holds(contents)}。`,
  replaced: (summary) => summary ? `現在的 ${summary}，還有名單和設定，會整份換成那時候的。` : '現在的名單和設定會整份換成那時候的。',
  lost: (count) => `現在有而備份裡沒有的 ${formatNumber(count)} 筆活動紀錄會不見。`,
  saved: '放回之前，紀元會先把現在的資料存一份。要回到現在的資料，到「看存過的備份」選「換掉資料之前存的」那一份。',
  saveFile: '請先下載現在的備份並確認留存，之後才會取代。如果後悔，可以把下載的檔案放回來。',
  keys: '現在的 AI 連線會失效。放回之後，到「連線」按「讓 AI 連進來」重新建立。',
  moved: '現在的資料有了新變動，所以還沒有放回。下面是重新算過的結果。AI 一直在做事的話，可以先取消，按「全部暫停」再試一次。',
  tooLarge: '這份備份放不回這裡',
  untouched: '還沒有取代任何資料。',
  ended: '這次試著還原已結束，請重新選擇備份。',
};

function currentContents({ residents, worlds, tasks, events, alerts }) {
  return [
    (residents > 0 || worlds > 0) && holds({ residents, worlds }),
    tasks > 0 && (formatNumber(tasks) + ' 件任務'),
    events > 0 && (formatNumber(events) + ' 筆活動紀錄'),
    alerts > 0 && (formatNumber(alerts) + ' 則警示'),
  ].filter(Boolean).join('、');
}

function consequences(preview, retention) {
  const { present_counts: now, newer, closes } = preview;
  return [TEXT.replaced(currentContents(now)), newer > 0 && TEXT.lost(newer), retention, closes.length > 0 && TEXT.keys];
}

async function confirmBackup(ctx, preview, { state, saveBefore, again }) {
  const { replaces } = preview;
  const download = replaces && !state.automatic;
  const text = [ctx.spaceName && `只放回「${ctx.spaceName}」，其他紀元不會變動。`, again && TEXT.moved, TEXT.madeAt(preview), ...(replaces ? consequences(preview, state.automatic ? TEXT.saved : TEXT.saveFile) : [])];
  const action = replaces ? (download ? TEXT.download : TEXT.replaces) : TEXT.fresh;
  const accepted = await confirmAction({ title: replaces ? TEXT.title : TEXT.fresh, text, action, danger: replaces && !download });
  if (!accepted || ctx.signal.aborted) return false;
  if (!download) return true;
  const saved = await saveBefore();
  if (!saved || ctx.signal.aborted) return false;
  const { file, name, about } = saved;
  const kind = await kindOf(file);
  const problem = whyNotBack(file.size, backupFileLimit(kind, state));
  if (problem) {
    showRecordCheck({ kind: 'backup', ok: false, summary: problem, checks: [{ status: 'passed', message: TEXT.untouched }] }, { title: TEXT.tooLarge, about: name });
    return false;
  }
  return confirmAction({ title: TEXT.title, text: [TEXT.madeAt(preview), ...consequences(preview, about)], action: TEXT.keep, danger: true });
}

const mayHaveChanged = (error) => ['data_moved_on', 'aeon_not_empty'].includes(error.code);

async function finish(api, preview, name) {
  return withBackupProgress('放回備份', name, async () => {
    try {
      return await putBack(api, preview.id, preview.replaces, preview.seen);
    } catch (error) {
      if (mayHaveChanged(error)) return null;
      throw error;
    }
  }, { canStop: false });
}

export async function importBackup(ctx, initial, { file, state, saveBefore }) {
  let preview = initial;
  while (preview.stage === 'ready') {
    if (!await confirmBackup(ctx, preview, { state, saveBefore, again: preview !== initial }) || ctx.signal.aborted) return false;
    const result = await finish(ctx.api, preview, file.name);
    if (result && ['tidy', 'done'].includes(result.stage)) {
      // The new data are already in place. The server can finish tidying up after this page is gone.
      void clearUp(ctx.api, result).catch(() => {});
      return true;
    }
    if (result) break;
    if (ctx.signal.aborted) return false;
    preview = await readPreview(ctx.api, preview.id);
    if (ctx.signal.aborted) return false;
  }
  throw new Error(TEXT.ended);
}
