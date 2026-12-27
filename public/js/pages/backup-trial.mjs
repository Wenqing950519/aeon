// 試著還原: puts a backup back for real into a place that is thrown away afterwards, and says what was there. Only where
// AEON keeps copies on somebody's own computer.
import { button } from '../components.mjs';
import { runAction } from '../overlay.mjs';
import { formatDate, formatNumber } from '../ui.mjs';
import { showRecordCheck } from './record-check.mjs';

const TEXT = {
  title: '試著還原',
  works: '試過了，放得回來。', useless: '試過了，放不回來。',
  contents: ({ residents, worlds, events }) => `放回來之後有 ${formatNumber(residents)} 位居民、${formatNumber(worlds)} 個世界、${formatNumber(events)} 筆活動紀錄。`,
  last: (at) => `最後一筆紀錄是 ${formatDate(at)} 的。`,
  untouched: '現在的資料沒有變。', goesOn: '現在的資料照常在用。試的時候多了新的改變，都還在。',
  newer: (count) => `真的放回來的話，現在有而備份裡沒有的 ${formatNumber(count)} 筆活動紀錄會不見。`,
  closes: (names, count) => `真的放回來的話，這 ${formatNumber(count)} 條 AI 連線就不能用了：${names}。`,
  names: (labels, count) => `${labels.map((label) => `「${label}」`).join('、')}${count > labels.length ? `，還有 ${formatNumber(count - labels.length)} 條` : ''}`,
};
const NAMED = 5;

export const holds = ({ residents, worlds }) => `${formatNumber(residents)} 位居民、${formatNumber(worlds)} 個世界`;

const passed = (message) => ({ status: 'passed', message });
const costs = (message) => ({ status: 'unconfirmed', message });

// Which connections would not work any more, as AEON worked it out. Null when all of them go on.
export const whichClose = ({ closes }) => (closes.length ? TEXT.closes(TEXT.names(closes.slice(0, NAMED).map(({ label }) => label), closes.length), closes.length) : null);

function whatWasFound(tried) {
  const { ok, reason, contents, last_at: last, newer, untouched } = tried;
  const present = passed(untouched ? TEXT.untouched : TEXT.goesOn);
  if (!ok) return [{ status: 'failed', message: reason }, present];
  const closing = whichClose(tried);
  return [passed(TEXT.contents(contents)), last && passed(TEXT.last(last)), present, newer > 0 && costs(TEXT.newer(newer)), closing && costs(closing)].filter(Boolean);
}

// notes(tried): more lines, for what else there is to say about a backup that works.
export const showTrial = (tried, { about, notes = () => [] }) => showRecordCheck(
  { kind: 'backup', ok: tried.ok, summary: tried.ok ? TEXT.works : TEXT.useless, checks: [...whatWasFound(tried), ...(tried.ok ? notes(tried) : [])] },
  { title: TEXT.title, about },
);

// send() asks AEON to try it.
export const tryButton = (send, { label, small, about, notes, onStart }) => button(label, {
  small, variant: small ? undefined : 'primary',
  onclick: async (node) => {
    const tried = await runAction(node, send);
    if (!tried) return;
    onStart?.();
    showTrial(tried, { about, notes });
  },
});
