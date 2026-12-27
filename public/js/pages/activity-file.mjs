// The part of the activity log that is on screen as a table to keep, with everything that opening an entry would show.
import { saveFile } from '../files.mjs';
import { asSpreadsheet } from '../spreadsheet.mjs';
import { formatNumber } from '../ui.mjs';
import { wantedIn } from './activity-filters.mjs';
import { dateOf } from './activity-when.mjs';
import { detailsOf, personIn, readEntry } from './admin-activity.mjs';

const TEXT = {
  columns: ['時間', '發生什麼', '在哪裡', '誰做的', '居民', '其他'],
  aeon: '紀元',
  file: (day) => `紀元的活動紀錄 ${day}.csv`,
  nothing: '沒有符合的紀錄，所以沒有下載。',
  saved: (count) => `下載好了，共 ${formatNumber(count)} 筆。用 Excel 或其他試算表打開。`,
  cut: (count) => `下載好了，只有最近的 ${formatNumber(count)} 筆。要更早的，先選日期再下載。`,
};

const AT_ONCE = 200; // as many as AEON gives
const MOST = 5000;

// A moment as every spreadsheet reads it: 2026-12-26 09:30:00
const written = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium' });

const asText = (value) => ([value].flat().map((part) => part.textContent ?? part).join('、'));

function rowOf(entry, ruleNames) {
  const { event, text, by } = entry;
  const details = detailsOf(entry, ruleNames).map(([label, value]) => `${label}：${asText(value)}`).join('；');
  return [written.format(new Date(event.at)), text, event.world_name ?? TEXT.aeon, by, personIn(event)?.name ?? '', details];
}

// One page after the other. All of them stop at the moment the first one was read.
async function everyEntry({ api }, wanted) {
  const entries = [];
  const next = async (until) => {
    const page = await api.get('/activity', { query: { ...wanted, until, from: entries.length, limit: AT_ONCE } });
    entries.push(...page.entries);
    return page.has_more && (entries.length >= MOST || next(page.until));
  };
  return { isCut: await next(wanted.until), entries };
}

// Returns what to tell the person.
export async function saveEntries(ctx, ruleNames) {
  const { entries, isCut } = await everyEntry(ctx, wantedIn(ctx.query));
  if (!entries.length) return TEXT.nothing;
  const table = asSpreadsheet({ columns: TEXT.columns, rows: entries.map((entry) => rowOf(readEntry(entry), ruleNames)) });
  saveFile(TEXT.file(dateOf()), new Blob([table], { type: 'text/csv' }));
  return (isCut ? TEXT.cut : TEXT.saved)(entries.length);
}
