// Both ordinary worlds and experiments edit catalogue entries with the same fields.
// Keep stable item IDs across edits so a saved source stays attached to the same option.
import { button } from '../components.mjs';
import { numberField, selectField, textField } from '../forms.mjs';
import { fill, h } from '../ui.mjs';

const TEXT = {
  title: '選項目錄', item: '選項', add: '新增選項', remove: '移除', empty: '留空會使用範本原本的目錄。',
  vendor: '品牌', label: '商品名稱', base: '單價（點）', details: '商品說明', extra: '其他條件',
  fee: '額外費用（點）', stock: '庫存', category: '類別', shop: '商品', travel: '旅行', cloud: '雲端服務',
  name: '名稱', description: '說明', source: '資料名稱', price: '價格（點）',
};
const prefix = (template) => 'catalog.' + template + '.';

export function readCatalog(template, values) {
  const entries = new Map();
  const start = prefix(template);
  for (const [name, value] of Object.entries(values)) {
    if (!name.startsWith(start)) continue;
    const [index, key] = name.slice(start.length).split('.');
    if (!entries.has(index)) entries.set(index, {});
    entries.get(index)[key] = value;
  }
  return entries.size ? [...entries.values()] : undefined;
}

function itemFields(template, entry, stem) {
  const field = (key, max, extra) => ({ name: stem + key, label: TEXT[key], value: entry[key], max, ...extra });
  const points = (key, optional = true, max = 100000) => numberField(field(key, max, { min: 0, optional }));
  if (template !== 'procurement') return [
    textField(field('name', 80)),
    textField(field('description', 600, { lines: 2 })),
    points('price', true, 1000000), textField(field('source', 120, { optional: true })),
  ];
  return [
    textField(field('vendor', 80)), textField(field('label', 100)), points('base', false),
    textField(field('details', 500, { optional: true, lines: 2 })),
    h('details', null, h('summary', null, TEXT.extra), h('div.form', null,
      points('fee'), points('stock', true, 10000),
      selectField({ ...field('category'), value: entry.category ?? 'shop', options: ['shop', 'travel', 'cloud'].map((value) => ({ value, label: TEXT[value] })) }))),
  ];
}

export function catalogField(template, values, defaults) {
  const saved = readCatalog(template, values) ?? (Array.isArray(defaults) ? defaults : []);
  const ids = new Set(saved.map(({ id }) => id));
  const list = h('div.form');
  const count = h('summary');
  let next = 0;
  function recount() {
    fill(count, TEXT.title, ' · ', list.children.length);
  }
  function append(entry) {
    const index = ++next;
    let suffix = index;
    let id = entry.id ?? 'item_' + suffix;
    while (!entry.id && ids.has(id)) id = 'item_' + ++suffix;
    ids.add(id);
    const stem = prefix(template) + index + '.';
    const remove = button(TEXT.remove, { small: true, onclick: () => { row.remove(); recount(); add.focus(); } });
    const row = h('div.stack', null, h('div.row-wide', null, h('strong', null, TEXT.item + ' ' + index), remove),
      h('input', { type: 'hidden', name: stem + 'id', value: id }), itemFields(template, entry, stem));
    list.append(row);
    recount();
    return row;
  }
  const add = button(TEXT.add, { icon: 'add', small: true, onclick: () => append({}).querySelector('.input').focus() });
  for (const entry of saved) append(entry);
  recount();
  return h('details', null, count, h('div.form', null, h('p.field-help', null, TEXT.empty), list, h('div.row', null, add)));
}
