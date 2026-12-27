import assert from 'node:assert/strict';
import test from 'node:test';
import { addResidents, openBase } from './helpers.mjs';
import { openApp } from './whole-app.mjs';

const app = await openApp();
const { all, open, press, settled } = app;
const screen = () => all('main')[0].textContent;
const field = (name, value) => all('dialog [name]').find((item) => item.name === name && (value == null || item.value === value));

async function edit(name, value, checked) {
  const node = field(name, checked == null ? undefined : value);
  assert.ok(node, name);
  if (checked == null) node.value = value;
  else node.checked = checked;
  node.dispatchEvent(new Event('change'));
  await settled();
}

test('the lab keeps its comparisons and leads to a frozen reading, grouped worlds and a downloadable report', async (t) => {
  const base = openBase(t);
  app.use(base);
  const [first, second] = await addResidents(base.ctx, 2);
  await open('#/lab');
  assert.ok(all('a[href="#/experiments"]').length);
  await open('#/experiments');
  await press('固定教材');
  await edit('name', '共用教材');
  await edit('title', '手冊');
  const passage = '   這裡的 <img> 應當是文字。\n';
  await edit('text', passage);
  await press('儲存教材');
  const { corpora: [corpus] } = await base.must('GET', '/api/corpora');
  const { corpus: frozen } = await base.must('GET', '/api/corpora/' + corpus.id);
  assert.equal(frozen.content[0].text, passage);
  assert.match(screen(), /共用教材/);
  await press('查看教材');
  assert.match(all('dialog')[0].textContent, /<img>/);
  assert.equal(all('dialog img').length, 0);
  await open('#/lab');
  await open('#/experiments');
  await press('建立實驗');
  await edit('name', '口碑研究');
  await edit('template', 'tool_choice');
  await edit('design', 'mixed');
  await edit('corpus_id', corpus.id);
  await edit('members1', first, true);
  await edit('members2', first, true);
  await press('建立草稿');
  assert.match(all('dialog .field-error')[0].textContent, /混居/);
  await edit('members2', first, false);
  await edit('members2', second, true);
  await edit('seed', '126');
  await press('建立草稿');
  const { experiments: [experiment] } = await base.must('GET', '/api/experiments');
  assert.equal(experiment.corpus_id, corpus.id);
  assert.deepEqual(experiment.groups.map((g) => [g.exposed, g.residents]), [[true, [first]], [false, [second]]]);
  assert.equal(experiment.seed, 126);
  assert.equal(experiment.worlds.length, 1);
  assert.match(screen(), /口碑研究.*下載 CSV.*下載 JSON/);
  assert.match(screen(), /混居互動/);
  assert.deepEqual(app.troubles(), []);
  await press('開始');
  const [{ world_id: id }] = experiment.worlds;
  const { world } = await base.must('GET', '/api/worlds/' + id);
  assert.equal(world.status, 'running');
  assert.ok(all('a[href="#/worlds/' + id + '"]').length);
  assert.deepEqual(app.alarms(), []);
  await open('#/residents/' + first + '?tab=ledger');
  assert.match(screen(), /信念與印象.*品牌與工具印象.*人際關係/);
  assert.deepEqual(app.alarms(), []);
  await press('修改資料');
  assert.match(all('dialog')[0].textContent, /網頁.*回覆.*審核/);
  await press('取消');
});

test('a new space points to resident creation instead of an impossible empty assignment', async (t) => {
  app.use(openBase(t));
  await open('#/experiments');
  await press('建立實驗');
  assert.ok(all('dialog a[href="#/residents?new=1"]').length);
  assert.equal(all('dialog form').length, 0);
  await press('關閉');
});

test('an entire roster can enter three isolated arms with a custom shop and paged results', async (t) => {
  const base = openBase(t);
  app.use(base);
  await base.must('POST', '/api/eras', { name: '大名單', kind: 'blank', initial: { count: 26 } });
  await open('#/lab');
  await open('#/experiments');
  await press('建立實驗');
  await edit('name', '同一批居民');
  await edit('template', 'procurement');
  await edit('config.goal', '挑選一個背包');
  await press('新增選項');
  await edit('catalog.procurement.1.vendor', '青梅');
  await edit('catalog.procurement.1.label', '小背包');
  await edit('catalog.procurement.1.base', '8');
  await press('增加一組');
  for (let arm = 1; arm <= 3; arm++) await press('整批選取');
  await press('建立草稿');
  assert.deepEqual(all('dialog .field-error').map((p) => p.textContent), []);
  const { experiments: [study] } = await base.must('GET', '/api/experiments');
  assert.deepEqual(study.worlds.map((world) => world.participants), [26, 26, 26]);
  assert.equal(study.design, 'isolated');
  assert.equal(all('li.experiment-record').length, 50);
  await press('下一頁');
  assert.equal(all('li.experiment-record').length, 28);
  assert.deepEqual(app.troubles(), []);
});

test('a custom catalogue keeps the edited rows, including a zero price, when residents are changed', async () => {
  const { catalogField, readCatalog } = await import('../public/js/pages/catalog-field.mjs');
  const { readForm } = await import('../public/js/forms.mjs');
  const form = app.page.createElement('form');
  const example = [{ id: 'a', name: '甲', price: 0, description: '沒有費用', source: '甲的手冊' }];
  form.append(catalogField('tool_choice', {}, example));
  assert.deepEqual(readCatalog('tool_choice', readForm(form)), example);
  form.querySelector('[name="catalog.tool_choice.1.name"]').value = '乙';
  const values = readForm(form);
  form.replaceChildren(catalogField('tool_choice', values, []));
  assert.deepEqual(readCatalog('tool_choice', readForm(form)), [{ ...example[0], name: '乙' }]);
  assert.equal(readCatalog('procurement', values), undefined);
});

test('one current impression, its older versions and a named relationship are readable without internal IDs', async () => {
  const { ledgerTab } = await import('../public/js/pages/resident-ledger.mjs');
  const entry = (id, subject, text) => ({ id, subject, created_at: '2026-12-27T07:20:00Z', value: { text, score: 0, confidence: 80 } });
  const current = { beliefs: [], impressions: [entry(2, '青梅', '後來換了')], relations: [entry(3, 'res_abcd', '曾經幫忙')] };
  const history = { ...current, impressions: [...current.impressions, entry(1, '青梅', '起初喜歡')] };
  const ledger = ledgerTab({ current, history, relation_names: { res_abcd: '小茉' } });
  assert.match(ledger.textContent, /青梅.*後來換了.*80%.*起初喜歡.*小茉/);
  assert.doesNotMatch(ledger.textContent, /res_abcd/);
  assert.equal(ledger.textContent.match(/後來換了/g).length, 1);
});
