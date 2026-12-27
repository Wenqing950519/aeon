import { button, mark, meter, pageFrame, pager, panel } from '../components.mjs';
import { saveFile } from '../files.mjs';
import { fill, formatNumber, h } from '../ui.mjs';
import { TASK_STATUS, WORLD_STATUS } from '../words.mjs';
import { viewCorpus } from './experiment-corpus.mjs';
import { ABOUT, DESIGN } from './experiment-form.mjs';
import { PAGE } from './paging.mjs';

const TEXT = {
  back: '分組實驗', worlds: '實驗中的世界', start: '開始', started: '世界開始了。', shared: '各組一起參加',
  draft: '確認分組後，逐一開始。進入世界就能查看任務，讓 AI 連進來替研究副本做決定。',
  groups: '分組結果', records: '每次決定', exposed: '提供教材', unexposed: '未提供教材',
  pending: '等這回合結算', forced: '代為略過', nothing: '還沒有記錄到選擇。',
  csv: '下載 CSV', json: '下載 JSON', seed: '起始數字', count: '每次選擇都會計入。同一人可在不同回合選擇多次。',
  shop: '採購按實際下單次數計算。', complete: '所有回合都交回決定才算完成。',
};

function startWorld(ctx, world) {
  return button(TEXT.start, { small: true, variant: 'primary',
    onclick: (node) => ctx.act(node, () => ctx.api.post('/worlds/' + world.world_id + '/start'), { done: TEXT.started }) });
}

function stages(ctx, worlds) {
  const item = (world) => h('li.experiment-line', null,
    h('div.stack-tight', null, h('a.link.strong', { href: '#/worlds/' + world.world_id }, world.name),
      h('p.small.soft', null, world.group ?? TEXT.shared, ' · ', world.participants, ' 位')),
    h('div.row', null, mark(WORLD_STATUS[world.status]), world.status === 'draft' && startWorld(ctx, world)));
  return panel({ title: TEXT.worlds, body: [
    worlds.some(({ status }) => status === 'draft') && h('p.small.soft', null, TEXT.draft),
    h('ul', null, worlds.map(item)),
  ] });
}

function summaryCard(group) {
  const choices = Object.entries(group.choices).sort((a, b) => b[1] - a[1]);
  const total = choices.reduce((sum, [, count]) => sum + count, 0);
  const choice = ([name, count]) => h('li.stack-tight', null,
    h('div.experiment-line', null, h('span', null, name), h('span.num', null, formatNumber(count), ' 次')),
    meter(count, total, { text: name + ' · ' + count + ' / ' + total, tone: 'world' }));
  return h('li.experiment-group.stack', null,
    h('h3', null, group.group), h('p.small.soft', null, group.exposed ? TEXT.exposed : TEXT.unexposed,
      ' · ', group.participants, ' 位，完成 ', group.completed, ' 位，未完成 ', group.unfinished, ' 位'),
    choices.length ? h('ul.stack', null, choices.map(choice)) : h('p.soft', null, TEXT.nothing),
    h('p.small.soft', null, '共花 ', formatNumber(group.spent), ' 點 · 引用 ', formatNumber(group.citations), ' 次'));
}

function result(row) {
  const state = row.status === 'unsettled' ? TEXT.pending : (TASK_STATUS[row.status] ?? WORLD_STATUS[row.status]).label;
  const facts = [
    row.step != null && '第 ' + row.step + ' 步',
    row.position != null && '排在第 ' + row.position + ' 位',
    row.price != null && '單價 ' + formatNumber(row.price) + ' 點',
    row.model, row.forced && TEXT.forced,
  ].filter(Boolean);
  return h('li.experiment-record.stack-tight', null,
    h('p', null, h('a.link.strong', { href: '#/residents/' + row.resident_id }, row.name),
      ' · ', row.group, row.round > 0 && ' · 第 ' + row.round + ' 回合', ' · ', state),
    row.choice && h('p', null, '選擇 ', row.choice),
    facts.length > 0 && h('p.small.soft', null, facts.join(' · ')),
    row.citations.length > 0 && h('p.small.soft', null,
      row.citation_type === 'requested' ? '要求引用' : '自願引用', ' · ', row.citations.join('、')));
}

function decisions(ctx, rows) {
  const list = h('ol');
  const tools = h('div');
  function move(from) {
    const page = rows.slice(from, from + PAGE);
    fill(list, page.map(result));
    fill(tools, pager({ from, shown: page.length, total: rows.length }, { size: PAGE, name: TEXT.records, onMove: move }));
    ctx.setQuery({ from: from || null });
  }
  const from = Number(ctx.query.from);
  move(Number.isSafeInteger(from) && from > 0 && from < rows.length ? from : 0);
  return panel({ title: TEXT.records, tools: [tools], body: list });
}

function downloads(report) {
  const { csv, ...data } = report;
  const file = data.experiment.name;
  const sheet = () => saveFile(file + '.csv', new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  return [
    button(TEXT.csv, { icon: 'download', onclick: sheet }),
    button(TEXT.json, { icon: 'download', onclick: () => saveFile(file + '.json', data) }),
  ];
}

export function reportPage(ctx, report) {
  const { experiment, summary, rows } = report;
  ctx.setTitle(experiment.name);
  return pageFrame({
    title: experiment.name, crumb: { label: TEXT.back, href: '#/experiments' }, actions: downloads(report),
    body: h('div.stack.experiments', null,
      h('section.stack', null,
        h('div.experiment-line', null, h('h2', null, DESIGN[experiment.design], ' · ', TEXT.seed, ' ', experiment.seed),
          experiment.corpus_id && viewCorpus(ctx, experiment.corpus_id)),
        h('p.soft', null, ABOUT[experiment.design]), experiment.purpose && h('p.prose', null, experiment.purpose)),
      stages(ctx, experiment.worlds),
      panel({ title: TEXT.groups, body: [
        h('p.small.soft', null, experiment.template === 'procurement' ? TEXT.shop : TEXT.count, TEXT.complete),
        h('ul.experiment-grid', null, summary.map(summaryCard)),
      ] }),
      rows.length > 0 && decisions(ctx, rows)),
  });
}
