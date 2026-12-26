// The place where a template draws its own board. If the board for a template is missing or fails, a plain one takes over.
import { emptyState, residentColor, tabs, tile, tiles } from '../components.mjs';
import { boardChart } from '../plots.mjs';
import { h, refill } from '../ui.mjs';

const TEXT = { charts: '世界的圖表', nothing: '第一回合結算後，這裡會有圖表。' };

function plainBoard({ people, board }) {
  const colors = new Map(people.map(({ name, color }) => [name, residentColor(color)]));
  const drawChart = (chart) => boardChart(chart, { colorOf: ({ name }) => colors.get(name) }) ?? emptyState({ text: TEXT.nothing });
  return h('div.plain-board', null,
    tiles(...board.metrics.map(({ label, value, unit }) => tile({ label, value, unit }))),
    board.charts.length > 0 && tabs({ label: TEXT.charts, items: board.charts.map((chart) => ({ id: chart.id, label: chart.title, draw: () => drawChart(chart) })) }));
}

async function readBoard(data) {
  const { world, events, reload, ...detail } = data;
  try {
    const { renderBoard } = await import('../templates/index.mjs');
    return await renderBoard({ world, detail: { world, ...detail }, events, reload });
  } catch (error) {
    console.warn('The board of this template could not be drawn.', error);
    return plainBoard(data);
  }
}

// One node for as long as the page is open, so the old board stays visible while the new one is prepared.
export function createBoard() {
  const node = h('div.world-board');
  let newest = 0;
  async function update(data) {
    const turn = newest += 1;
    const board = await readBoard(data);
    if (turn !== newest) return;
    refill(node, board);
  }
  return { node, update };
}
