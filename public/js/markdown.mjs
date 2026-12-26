// A small Markdown reader: headings, paragraphs, lists, tables, inline code and bold.
// Everything becomes text nodes through h(), so nothing in the source can turn into markup.
import { h } from './ui.mjs';

const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE_ROW = /^\|?[\s:|-]+\|?$/;
const BULLET = /^\s*[-*]\s+/;
const NUMBERED = /^\s*\d+\.\s+/;
const INLINE = /(`[^`]+`|\*\*.+?\*\*)/;

const inline = (text) => text.split(INLINE).map((part) => {
  if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return h('code', null, part.slice(1, -1));
  if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return h('strong', null, part.slice(2, -2));
  return part;
});

const cellsOf = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'));

const kindOf = (line) => {
  if (!line.trim()) return 'blank';
  if (HEADING.test(line)) return 'heading';
  if (line.trimStart().startsWith('|')) return 'table';
  if (BULLET.test(line)) return 'bullet';
  return NUMBERED.test(line) ? 'numbered' : 'text';
};

function drawTable(lines) {
  const [head, ...body] = lines.filter((line) => !RULE_ROW.test(line)).map(cellsOf);
  return h('table.table', null,
    h('thead', null, h('tr', null, head.map((cell) => h('th', { scope: 'col' }, inline(cell))))),
    h('tbody', null, body.map((cells) => h('tr', null, cells.map((cell) => h('td', null, inline(cell)))))));
}

const drawList = (tag, marker) => (lines) => h(tag, null, lines.map((line) => h('li', null, inline(line.replace(marker, '')))));

const DRAW = {
  blank: () => [],
  heading: (lines) => lines.map((line) => {
    const [, marks, text] = line.match(HEADING);
    return h(`h${marks.length}`, null, inline(text));
  }),
  table: drawTable,
  bullet: drawList('ul', BULLET),
  numbered: drawList('ol', NUMBERED),
  text: (lines) => h('p', null, inline(lines.join('\n'))),
};

// Neighbouring lines of the same kind form one block. Returns one node holding all of them.
export function renderMarkdown(text) {
  const blocks = [];
  for (const line of text.split(/\r?\n/)) {
    const kind = kindOf(line);
    if (blocks.at(-1)?.kind === kind) blocks.at(-1).lines.push(line);
    else blocks.push({ kind, lines: [line] });
  }
  return h('div.markdown', null, blocks.map(({ kind, lines }) => DRAW[kind](lines)));
}
