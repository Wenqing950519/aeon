// Keep source material separate from what the resident says about it.
import { facts } from '../components.mjs';
import { formatDate, h } from '../ui.mjs';

const actions = {
  index: '查離線索引', library: '圖書館閱讀', note: '留私人筆記', compute: '隔離運算', search: '公開搜尋', open: '開啟正文',
  invite: '邀請合作', reply: '回應邀請', withdraw: '退出合作', propose: '提出提案', fulfill: '履行約定', publish: '公開作品',
};
const coverage = { summary: '只看過摘要', body: '已讀取正文', reported: '由工具回報' };
const status = { pending: '待確認', failed: '失敗', unknown: '未驗證' };
export const discoveryTitle = (action) => actions[action] ?? '限時探索';
const entry = (label, value) => value && h('p.small.soft', null, label, ' · ', value);
const external = (href, title) => h('a.link', { href, target: '_blank', rel: 'noopener noreferrer' }, title);
const dateOf = (value) => value && (value.length === 10 ? value : formatDate(value));

function publicLink(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\\\s]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/\.$/, '');
  if (!/^[a-z\d.-]+\.[a-z][a-z\d-]+$/i.test(host) || /\.(local|localhost|localdomain|internal|lan|home|arpa|onion|test|invalid|example)$/i.test(host)) return null;
  return url.href;
}

function reference(hit) {
  const { title, date, url, summary } = hit;
  const href = hit.kind === 'bibliography' && !url?.startsWith('https://doi.org/') ? null : publicLink(url);
  const wiki = /^https:\/\/(?:en|zh)\.wikipedia\.org\/\?curid=[1-9]\d*$/.test(href);
  return h('div.stack-tight', null, href ? external(href, title || '查看原文') : h('strong', null, title),
    hit.kind === 'bibliography' && h('p.tiny.soft', null, '書目線索，尚未讀取原文'),
    date && h('p.small.soft', null, dateOf(date)),
    summary && h('p.small', null, summary),
    wiki && h('p.tiny.soft', null, '維基百科貢獻者，純文字節錄，已省略格式並截短。', external('https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0')));
}

function calculation(value) {
  if (Array.isArray(value)) return value.length ? value.join('、') : '沒有符合的數字';
  if (!value || typeof value !== 'object') return String(value);
  const { count, sum, min, max, mean } = value;
  return facts([['筆數', count], ['合計', sum], ['最小值', min], ['最大值', max], ['平均', mean]].filter(([, number]) => Number.isFinite(number)));
}

// Keep full works and excerpts on their own resident's evidence screen.
export function discoveryRecord({ decision, result }) {
  const data = result?.discovery;
  if (!data) return null;
  const tool = decision.tool;
  const page = data.action === 'open' && data.status === 'ok';
  const book = data.action === 'library' && data.status === 'ok';
  const hits = data.hits?.map((hit) => ({ ...hit, summary: hit.text }));
  const visible = {
    ...data, title: page ? null : data.title ?? tool.title, answer: tool.answer,
    source: page ? data : book && data.url && { url: data.url, title: '查看原始來源' },
    results: hits ?? data.results ?? [],
    coverage: { search: 'summary', open: 'body' }[data.action],
  };
  return h('div.stack', null,
    discoveryLine(visible, new Map()),
    (page || book) && h('p', null, data.text),
    tool.text && h('p', null, tool.text),
    tool.action === 'compute' && facts([
      ['輸入資料', calculation(tool.data)], ['計算步驟', tool.program.split('\n').map((line) => h('p', null, line))],
      data.output !== undefined && ['運算結果', calculation(data.output)],
    ]));
}

function cooperation(data, names) {
  const state = {
    invited: '已邀請', pending_review: '資源待審核', open: '開放回應', withdrawn: '已退出', accepted: '已接受', declined: '已拒絕',
  };
  return [
    entry('邀請對象', names.get(data.to)),
    entry('回應', { accept: '接受', decline: '拒絕' }[data.answer]),
    entry('當時狀態', state[data.thread_status]),
  ];
}

function displayedOutput({ output, output_omitted: omitted }) {
  if (output === undefined) return null;
  const value = calculation(output);
  return h('div.stack-tight', null, h('strong', null, '運算結果'), typeof value === 'string' ? h('p', null, value) : value,
    omitted > 0 && h('p.small.soft', null, `另外 ${omitted} 筆可到這一步的紀錄查看。`));
}

function discoveryLine(data, names, showOutput = false) {
  const { action, query, cache, fetched_at: at, summary, results, source, title, page, pages } = data;
  const label = status[data.status] ?? (action === 'search' && !results?.length ? '沒有結果' : coverage[data.coverage]);
  const reading = action === 'library' && page > 0 && `第 ${page} 頁${pages > 0 ? `，共 ${pages} 頁` : ''}`;
  return h('div.explore-source.stack', null,
    h('strong', null, [actions[action], label, cache === true && '取自快取'].filter(Boolean).join(' · ')),
    entry('查詢', query), entry('取得時間', dateOf(at)),
    title && h('strong', null, title), entry('閱讀進度', reading), cooperation(data, names),
    summary && !reading && h('p', null, summary),
    showOutput && displayedOutput(data),
    source && reference(source),
    results?.map(reference));
}

function visibleBefore({ exposure, topics }) {
  if (!exposure) return null;
  const { tools, books, works, threads, results, people } = exposure;
  const counts = [[books, '筆館藏'], [works, '件作品'], [threads, '則討論'], [results, '筆搜尋結果'], [people, '位居民']]
    .filter(([list]) => list?.length).map(([list, unit]) => `${list.length} ${unit}`);
  return [
    entry('當時可用', tools?.map((tool) => actions[tool]).filter(Boolean).join('、')),
    entry('可見主題', topics?.map((topic) => topic.title).join('、')), entry('其他線索', counts.join('、')),
  ];
}

function choicesBefore(item, kinds) {
  const offered = item.offered?.kinds?.map((kind) => kinds[kind]).filter(Boolean).join('、');
  if (!offered && !item.exposure) return null;
  return h('details', null, h('summary', null, '查看當時可見的選項'), entry('當時可選', offered), visibleBefore(item));
}

export function traceOf(item, names, kinds) {
  const how = { requested: '應要求', reply: '回應他人', resident: '居民自選' };
  return [
    entry('選擇來源', how[item.selection]),
    choicesBefore(item, kinds),
    item.discovery && discoveryLine(item.discovery, names, true),
    item.kind === 'web' && entry('工具回報時間', dateOf(item.fetched_at)),
    entry('留下的問題', item.open_question), entry('待查資料', item.web_question),
    entry('計畫', item.goal || { complete: '已完成', drop: '已放下' }[item.goal_action]),
  ];
}

export function usageOf(usage) {
  const count = (name) => `${usage[name]} 次`;
  return facts([
    ['離線查詢', count('index_queries')], ['指定頁請求', count('fixed_page_requests')],
    ['公開搜尋', count('searches')], ['開啟正文', count('page_requests')],
    ['成功讀取', count('pages_read')], ['快取命中', count('cache_hits')],
    ['網路失敗', count('web_failures')], ['待查項目', `${usage.web_pending} 筆`],
    ['隔離運算', count('computations')], ['居民合作', count('social_actions')],
  ]);
}
