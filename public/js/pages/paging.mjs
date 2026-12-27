// Lists that come a page at a time. Where each list stands is kept in the address, so that coming back shows the same rows.
import { pager } from '../components.mjs';
import { openDrawer } from '../overlay.mjs';
import { h } from '../ui.mjs';

export const PAGE = 50; // rows on one page, as AEON gives them

// Another part of a list, or another filter.
export function turnTo(ctx, change) {
  ctx.setQuery(change);
  ctx.refresh();
}

// list: { from, total } as the API gives it. shown: how many rows of it are here. name: its word in the address.
export const listPager = (ctx, { name, label, list: { from, total }, shown }) =>
  pager({ from, total, shown }, { size: PAGE, name: label, onMove: (to) => turnTo(ctx, { [name]: to || null }) });

// The same below a list, and only where there is another page.
export const pagerRow = (ctx, options) => (options.list.total > options.shown ? h('p.pager-row', null, listPager(ctx, options)) : null);

// One part of a list of tasks, for openList. query: the filters of GET /api/tasks, and from.
export async function readTasks(ctx, query) {
  const { tasks, from, total } = await ctx.api.get('/tasks', { query });
  return { items: tasks, from, total };
}

// A long list beside the page, for what the page itself has no room for. read(from) resolves to { items, from, total }
// and draw(items) shows them.
export function openList(ctx, { title, width, read, draw }) {
  let start = 0;
  const onMove = (from) => { start = from; ctx.refresh(); };
  openDrawer({
    title, width,
    body: ctx.live({
      selector: 'div.stack',
      load: () => read(start),
      draw: ({ items, from, total }) => [total > items.length && h('p.pager-row', null, pager({ from, total, shown: items.length }, { size: PAGE, name: title, onMove })), draw(items)],
    }),
  });
}
