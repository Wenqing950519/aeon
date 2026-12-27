// How a backup looks as a file: a line for its beginning, one that names each table, one for every row, one that ends the
// table, and one for the end. So it is written, sent and read a part at a time, and nobody ever has to hold all of it.
import { sha256 } from './canonical.mjs';
import { SAVED } from '../store/schema.mjs';

// A new table needs a new number.
export const FORMAT = 'aeon-backup-6';
// A version 5 fingerprint ends at life_actions. Even an empty table changes the print.
export const VERSION_FIVE = [
  'settings', 'eras', 'cast_profiles', 'blank_seats', 'residents', 'memory_versions', 'lives', 'worlds', 'research_copies',
  'seats', 'lessons', 'origins', 'snapshots', 'pieces', 'events', 'tasks', 'alerts', 'life_actions',
];
export const lineTables = (format) => {
  if (format === FORMAT) return SAVED;
  return format === 'aeon-backup-5' ? VERSION_FIVE : null;
};
export const newerFormat = (format) => Number(/^aeon-backup-(\d+)$/.exec(format)?.[1]) > Number(FORMAT.split('-').at(-1));

const PIECE = 64 * 1024;

// The fingerprint of a text too large to be held at once. It grows with the lines: whenever enough of them came together,
// they and the print so far make the next one. Whoever reads the text in parts goes on from such a place, knowing only
// the print.
function startPrint(print = '') {
  let now = print;
  let waiting = '';
  async function settle() {
    now = await sha256(now + waiting);
    waiting = '';
    return now;
  }
  return {
    settle,
    // Resolves to the new print at a place where somebody can go on later, or to null.
    async add(line) {
      waiting += `${line}\n`;
      return waiting.length < PIECE ? null : settle();
    },
  };
}

const HEAD = /^\{"format":"([^"]*)","exported_at":"([^"]*)","tables":\{$/;
const TABLE_END = /^\],?$/;
const END = /^\},"fingerprint":"([0-9a-f]{64})"\}$/;
const NEWLINE = 10;
const END_LENGTH = 200; // bytes, more than the last line has

export const START = { table: -1, is_open: false, print: '' };

// Something in the file is not the way AEON writes it.
export class UnreadableFile extends Error {}

// tables: [name, async generator of lists of rows, each row as text]. The rows of a table count for the fingerprint under
// its name, so none of them can move to another one.
export async function* writeLines({ format, at, tables }) {
  const print = startPrint();
  let now = '';
  yield `{"format":"${format}","exported_at":"${at}","tables":{\n`;
  for (const [position, [name, rows]] of tables.entries()) {
    await print.add(name);
    let between = `"${name}":[\n`;
    for await (const texts of rows) {
      yield between + texts.join(',\n');
      for (const text of texts) await print.add(text);
      between = ',\n';
    }
    now = await print.settle();
    yield `${between === ',\n' ? '\n' : between}]${position < tables.length - 1 ? ',' : ''}\n`;
  }
  yield `},"fingerprint":"${now}"}`;
}

// The same fingerprint for rows that are there as a whole. tables: [name, rows as texts].
export async function printOf(tables) {
  const print = startPrint();
  let now = '';
  for (const [name, rows] of tables) {
    await print.add(name);
    for (const text of rows) await print.add(text);
    now = await print.settle();
  }
  return now;
}

// Whether these bytes are the last ones of a complete file. A download that broke off has no such end.
export const isEnd = (bytes) => END.test(new TextDecoder().decode(bytes.subarray(-END_LENGTH)).trimEnd().split('\n').at(-1));

// The complete lines at the beginning of some bytes, and where each of them ends.
export function splitLines(bytes, isLast) {
  const ends = [];
  for (let at = bytes.indexOf(NEWLINE); at >= 0; at = bytes.indexOf(NEWLINE, at + 1)) ends.push(at + 1);
  if (isLast && (ends.at(-1) ?? 0) < bytes.length) ends.push(bytes.length);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, ends.at(-1) ?? 0));
  } catch (cause) {
    throw new UnreadableFile('not UTF-8', { cause });
  }
  return { ends, text, lines: text.split('\n').slice(0, ends.length) };
}

function readRow(text) {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new UnreadableFile('a row is broken', { cause });
  }
}

const readHead = (line) => {
  const [, format, at] = HEAD.exec(line) ?? [];
  if (!format) throw new UnreadableFile('this is not how a backup begins');
  return { format, exported_at: at };
};

// Goes on reading at `place`. Yields whatever can be put away for good, with the place behind it: somebody who comes back
// to that place reads on as if nothing had happened. lines: how many of them that took.
//   { head, place, lines }                    the beginning
//   { table, rows, place, lines }             some rows of a table, or its end
//   { is_whole, lines }                       the end; whether the fingerprint is the one of all that came before
export async function* readLines(place, all) {
  let { table, is_open: isOpen, print: now, more, format } = place;
  let tables = lineTables(format);
  const print = startPrint(now);
  let rows = [];
  const found = (index, settled) => {
    now = settled;
    const part = { table: tables[table], rows, lines: index + 1 };
    rows = [];
    if (!isOpen) table += 1;
    return { ...part, place: { table, is_open: isOpen, print: now, more, format } };
  };
  for (const [index, line] of all.entries()) {
    if (table < 0) {
      table = 0;
      const head = readHead(line);
      format = head.format;
      tables = lineTables(format);
      yield { head, place: { table, is_open: false, print: now, format }, lines: index + 1 };
    } else if (isOpen && line.startsWith('{')) {
      if (more === false) throw new UnreadableFile('missing row separator');
      more = line.endsWith(',');
      const text = more ? line.slice(0, -1) : line;
      rows.push(readRow(text));
      const settled = await print.add(text);
      if (settled) yield found(index, settled);
    } else if (isOpen && TABLE_END.test(line)) {
      if (more || line !== (table === tables.length - 1 ? ']' : '],')) throw new UnreadableFile('invalid table ending');
      more = null;
      isOpen = false;
      yield found(index, await print.settle());
    } else if (!isOpen && table < tables.length && line === `"${tables[table]}":[`) {
      isOpen = true;
      await print.add(tables[table]);
    } else {
      const [, fingerprint] = (!isOpen && table === tables.length && END.exec(line)) || [];
      if (!fingerprint) throw new UnreadableFile('this line does not belong here');
      yield { is_whole: fingerprint === now, lines: index + 1 };
      return;
    }
  }
}
