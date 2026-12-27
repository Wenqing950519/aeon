// The result of a world, to read here, to put into a document, to open in a spreadsheet, to print, or to give to an AI
// that writes a page about it.
import { copyPart } from '../clipboard.mjs';
import { button, emptyState, pageFrame } from '../components.mjs';
import { saveFile } from '../files.mjs';
import { runAction, toast } from '../overlay.mjs';
import { asSpreadsheet } from '../spreadsheet.mjs';
import { h } from '../ui.mjs';

const TEXT = {
  title: '世界的結果',
  copy: '複製整份', copied: '複製好了，可以貼到文件或信件裡。', selected: '已經選好了，請按 Ctrl+C 複製。',
  table: '下載表格', saved: '下載好了。每個決定一列，用 Excel 或其他試算表打開。', file: (name) => `${name}的每個決定.csv`,
  print: '列印或存成 PDF',
  write: '請 AI 寫成報告', task: (name) => `把「${name}」的結果寫成一頁報告`, asked: '交辦好了。這裡會看到誰來做，也可以貼給聊天 AI。',
  nothing: '還沒有結果', wait: '第一個決定出來之後，這裡就會整理好。', back: '回到這個世界',
};

const list = (lines) => h('ul', null, lines.map((line) => h('li', null, line)));

const cellOf = (value) => h('td', { class: typeof value === 'number' ? 'num' : null }, value);

// The border is for the document it is copied into. Here the style of the page decides.
const table = ({ columns, rows }) => h('div.report-table', null, h('table', { border: 1 },
  h('thead', null, h('tr', null, columns.map(({ label, unit }) => h('th', { scope: 'col' }, unit ? `${label}（${unit}）` : label)))),
  h('tbody', null, rows.map(([name, ...cells]) => h('tr', null, h('th', { scope: 'row' }, name), cells.map(cellOf))))));

const part = ({ title, note, lines, table: data, groups = [] }) => h('section', null,
  h('h3', null, title), note && h('p', null, note), data && table(data), lines && list(lines),
  groups.map((group) => [h('h4', null, group.title), list(group.lines)]));

const sheet = ({ title, subtitle, parts }) => h('article.report', { tabindex: 0, 'aria-label': title }, h('h2', null, title), h('p.report-about', null, subtitle), parts.map(part));

async function copy(node, report) {
  const isCopied = await copyPart(node.closest('.page').querySelector('.report'), report.text);
  toast(isCopied ? TEXT.copied : TEXT.selected);
}

async function download(ctx, { id, name }) {
  const decisions = await ctx.api.get(`/worlds/${id}/decisions`);
  saveFile(TEXT.file(name), new Blob([asSpreadsheet(decisions)], { type: 'text/csv' }));
}

async function askForPage(ctx, { world, brief }) {
  const { task } = await ctx.api.post('/tasks', { title: TEXT.task(world.name), brief });
  ctx.go(`/tasks/${task.id}`);
}

function draw(ctx, report) {
  const { world } = report;
  ctx.setTitle(report.title);
  const crumb = { label: world.name, href: `#/worlds/${world.id}` };
  if (!report.decisions) return pageFrame({ title: TEXT.title, crumb, body: emptyState({ page: true, title: TEXT.nothing, text: TEXT.wait, action: button(TEXT.back, { href: crumb.href }) }) });
  return pageFrame({
    title: TEXT.title, crumb,
    actions: [
      button(TEXT.write, { onclick: (node) => runAction(node, () => askForPage(ctx, report), { done: TEXT.asked }) }),
      button(TEXT.table, { icon: 'download', onclick: (node) => runAction(node, () => download(ctx, world), { done: TEXT.saved }) }),
      button(TEXT.print, { onclick: () => print() }),
      button(TEXT.copy, { icon: 'copy', variant: 'primary', onclick: (node) => copy(node, report) }),
    ],
    body: h('div.report-place.scroll', null, sheet(report)),
  });
}

export default {
  id: 'world-report',
  parent: 'worlds',
  route: '/worlds/:id/report',
  title: TEXT.title,
  styles: 'report',
  render: (ctx) => ctx.live({ selector: 'div.whole', load: () => ctx.api.get(`/worlds/${ctx.params.id}/report`), draw: (report) => draw(ctx, report) }),
};
