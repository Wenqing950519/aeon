// Permission, evidence of a working service, and actual use are independent.
import { h } from '../ui.mjs';

const types = {
  offline: '離線探索', fixed: '指定頁閱讀', search: '自主公開搜尋', compute: '隔離運算', social: '居民合作',
};
const yesNo = (value) => value == null ? '待確認' : value ? '是' : '否';
export const searchScopeLabel = (scope) => scope === 'web' ? '公開網頁' : '限中、英文維基百科';

export function capabilityTable(capabilities, scope) {
  const line = ([name, label]) => {
    const { allowed, connected, used } = capabilities[name] ?? {};
    return h('tr', { 'data-ability': name }, h('th', { scope: 'row' }, label,
      name === 'search' && allowed && h('div.tiny.soft', null, searchScopeLabel(scope))), h('td', null, yesNo(allowed)),
      h('td', null, yesNo(connected)), h('td.num', null, used == null ? '待確認' : `${used} 次`));
  };
  return h('table.explore-abilities', { 'aria-label': '本場能力' },
    h('thead', null, h('tr', null, ['能力', '允許使用', '已成功接通', '本場實際使用'].map((label) => h('th', { scope: 'col' }, label)))),
    h('tbody', null, Object.entries(types).map(line)));
}

export function abilityPreview({ search, search_scope, compute, social, web_limit: limit }, pages) {
  const chosen = { offline: true, fixed: pages > 0 && limit > 0, search: search && limit > 0, compute, social };
  const planned = Object.fromEntries(Object.entries(chosen).map(([key, allowed]) => [key, { allowed, used: 0 }]));
  return [
    capabilityTable(planned, search_scope),
    h('p.field-help', null, `可查街區資料、讀圖書館的離線內容、留下筆記。${pages} 位有可用的指定網址。接上後再依實際紀錄確認能力。`),
  ];
}
