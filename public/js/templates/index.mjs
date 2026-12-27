// The board of a world: a picture of what is happening, one drawing per template.
// A template without its own drawing gets the figures and tables the API already prepared.
import { emptyState, panel, table, tile, tiles } from '../components.mjs';
import { boardChart } from '../plots.mjs';
import { loadStyles } from '../styles.mjs';
import { h } from '../ui.mjs';
import { drawFreeform } from './freeform.mjs';
import { drawHarbor } from './harbor.mjs';
import { drawProcurement } from './procurement.mjs';

const TEXT = { someone: '另一位居民', noChart: '開始之後，這裡會有圖。', noRows: '目前沒有資料。' };

const STYLES = 'templates';

const plainTable = ({ title, columns, rows }) => (rows.length
  ? table({ label: title, columns: columns.map((label, index) => ({ label, cell: (row) => row[index] })), rows })
  : emptyState({ text: TEXT.noRows }));

const drawAny = ({ detail: { board } }) => h('div.board-any.scroll', { 'data-scroll': 'board' },
  tiles(...board.metrics.map(({ label, value, unit }) => tile({ label, value, unit }))),
  board.charts.map((chart) => panel({ title: chart.title, body: h('div.board-figure', null, boardChart(chart) ?? emptyState({ text: TEXT.noChart })) })),
  board.tables.map((spec) => panel({ title: spec.title, body: plainTable(spec) })));

const BOARDS = { harbor: drawHarbor, procurement: drawProcurement, freeform: drawFreeform, tool_choice: drawAny, geo_eval: drawAny };

// world and detail come from GET /worlds/:id, events from its activity log. reload() runs after the board changed something.
export async function renderBoard({ world, detail, events, reload }) {
  await loadStyles(STYLES);
  const people = new Map(detail.people.map((person) => [person.seat, person]));
  const personOf = (seat) => people.get(seat) ?? { name: TEXT.someone };
  const draw = BOARDS[world.template] ?? drawAny;
  return h('div.board', null, draw({ world, detail, events, reload, personOf }));
}
