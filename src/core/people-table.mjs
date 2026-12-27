// Reads people from a table: copied from a spreadsheet, from a chat, or saved as a file.
import { complain, fieldOf, isTrait, readRow, skip, withName } from './people-found.mjs';
import { ALL_MARKS, FENCE, ONLY_BULLET, looksLikeName, unmarked } from './people-marks.mjs';

const TITLE_ROWS = 5; // The headings may stand below a title.
const MOST_COLUMNS = 40;

// Cells in quotes may run over several lines. Each row knows the line it starts on.
function rowsOf(text, separator) {
  const cell = new RegExp(`(?:"((?:[^"]|"")*)"|([^${separator}\\n]*))(${separator}|\\n|$)`, 'gy');
  const rows = [];
  let row = { line: 1, cells: [] };
  let { line } = row;
  for (const [all, quoted, plain, end] of text.matchAll(cell)) {
    const own = unmarked(quoted?.replaceAll('""', '"') ?? plain);
    row.cells.push(row.cells.length ? own : own.replace(ALL_MARKS, ''));
    line += all.split('\n').length - 1;
    if (end && end !== '\n') continue;
    if (row.cells.some(Boolean)) rows.push(row);
    row = { line, cells: [] };
  }
  return rows;
}

// The rows of the table in this text, or null when it is written in some other way.
export function findTable(text) {
  const lines = text.split('\n').filter((line) => line.trim() && !FENCE.test(line));
  const holding = (mark) => lines.filter((line) => line.includes(mark)).length;
  if (holding('|') > 1) return rowsOf(text, '\\|');
  if (holding('\t') * 2 > lines.length) {
    const rows = rowsOf(text, '\\t');
    // A numbered list copied from a document has a tab after each number, and is still a list.
    return rows.some(({ cells }) => cells.filter((entry) => !ONLY_BULLET.test(entry)).length > 1) ? rows : null;
  }
  const headings = lines[0]?.split(',') ?? [];
  return headings.length > 1 && headings.some((heading) => fieldOf(heading) === 'name') ? rowsOf(text, ',') : null;
}

const fieldsIn = ({ cells }) => withName(cells.map(fieldOf));

// Without headings, the first column that is no numbering holds the names, unless it says the same again and again, as a
// department does, and a later one has a name of its own in every row. Everything else says who that is.
function readWithoutHeadings(found, rows) {
  const width = rows.reduce((most, { cells }) => Math.max(most, cells.length), 0);
  const columns = Array.from({ length: Math.min(width, MOST_COLUMNS) }, (_, at) => rows.map(({ cells }) => cells[at] ?? ''));
  const isWriting = columns.map((cells) => cells.some((entry) => !ONLY_BULLET.test(entry)));
  const areNames = (cells) => new Set(cells).size === cells.length && cells.every(looksLikeName);
  const first = isWriting.indexOf(true);
  const isGuess = isWriting.filter(Boolean).length > 2;
  const better = isGuess && new Set(columns[first]).size < rows.length ? columns.findIndex(areNames) : -1;
  const names = better === -1 ? first : better;
  const fields = columns.map((_, at) => (at === names ? 'name' : isWriting[at] ? 'persona' : 'order'));
  rows.forEach((row) => readRow(found, row, fields));
  if (isGuess) found.people[0]?.notes.push(`表格沒有標題列，先把第 ${names + 1} 欄當成名字，其他當成個性，請核對。`);
}

// What each column holds. A heading that has no place, and a second column of names, are told to the person.
function readHeadings(found, row) {
  const own = fieldsIn(row);
  const names = own.indexOf('name');
  return own.map((field, at) => {
    if (field ? field !== 'name' || at === names : isTrait(row.cells[at])) return field ?? 'trait';
    if (row.cells[at]) found.ignored.add(row.cells[at]);
    return undefined;
  });
}

export function readTable(found, all) {
  const isRuler = ({ cells }) => cells.every((entry) => /^:?-*:?$/.test(entry)) || FENCE.test(cells[0]);
  const { true: rows = [], false: rest = [] } = Object.groupBy(all.filter((row) => !isRuler(row)), ({ cells }) => cells.length > 1);
  rest.forEach(({ line, cells: [text] }) => skip(found, line, text));
  if (!rows.length) return null;
  const top = rows.slice(0, TITLE_ROWS).findIndex((row) => fieldsIn(row).includes('name'));
  if (top === -1) return readWithoutHeadings(found, rows);
  rows.slice(0, top).forEach(({ line, cells }) => skip(found, line, cells.filter(Boolean).join(' ')));
  const fields = readHeadings(found, rows[top]);
  const people = rows.slice(top + 1);
  people.forEach((row) => readRow(found, row, fields, rows[top].cells));
  return people.length || complain(found, rows[top].line, rows[top].cells.join(' '), '只有標題，下面沒有人。');
}
