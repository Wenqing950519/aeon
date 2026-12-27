// The research home reuses the current space's overview and recent activity. No extra polling.
import { entity, tile, tiles } from '../components.mjs';
import { icon } from '../icons.mjs';
import { formatNumber, h } from '../ui.mjs';
import { newsPanel } from './home-news.mjs';

const actions = [
  ['resident', '加入居民', '選擇空白居民、可控居民，或從紀元一帶入日常居民副本。', '#/residents'],
  ['world', '開一個世界', '挑選範本和居民，設定規則，觀察每回合的決定。', '#/worlds?new=1'],
  ['task', '交辦任務', '寫下問題和要交回的內容，例如請居民說明購買理由。', '#/tasks?new=1'],
  ['chart', '到實驗室看結果', '查看世界進度，或比較同一位居民在不同條件下的決定。', '#/lab'],
];

function totals({ counts, attention }) {
  const unfinished = counts.open_tasks + counts.claimed_tasks;
  return tiles(
    tile({ label: '居民', about: 'resident', value: counts.residents, unit: '位', href: '#/residents' }),
    tile({ label: '世界', about: 'world', value: counts.worlds, unit: '個', note: `${formatNumber(counts.running_worlds)} 個進行中`, href: '#/worlds' }),
    tile({ label: '未完成的任務', about: 'task', value: unfinished, unit: '件', note: `${formatNumber(counts.open_tasks)} 件待領`, href: '#/tasks' }),
    tile({ label: '待處理', about: 'alert', value: attention.total, unit: '件', href: attention.total ? '#/overview?see=1' : null }));
}

function actionCard([kind, title, text, href]) {
  const symbol = kind === 'chart' ? h('span.entity.t-neutral', null, icon('chart')) : entity(kind);
  return h('li', null, h('a.home-wish', { href, 'data-focus': `study-${kind}` }, symbol, h('strong', null, title), h('span.small.soft', null, text)));
}

export function researchHome(data, list) {
  return h('div.home.research-home', null,
    h('p.home-what.soft', null, '先加入居民，再開一個世界或交辦任務。這裡的居民只參與研究，做過的決定不會改變紀元一的居民。'),
    totals(data),
    h('section', null,
      h('h2', null, '研究專案'),
      h('ul.home-wishes', null, actions.map(actionCard))),
    h('div.home-news', null, list, newsPanel(data)));
}
