// The pages of the worlds: from nothing to a world whose rounds go on, and what somebody sees on the way.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase, runningWorld } from './helpers.mjs';
import { openApp } from './whole-app.mjs';

const { all, asked, open, page, press, settled, use } = await openApp();

// Another AEON for every test, and nothing left from the page before.
async function begin(t) {
  const base = openBase(t);
  use(base);
  await open('#/glossary');
  return base;
}
const field = (name, value) => all('dialog input, dialog select, dialog textarea').findLast((node) => node.name === name && (value === undefined || node.value === value));

// Whatever is around a field hears of a change in it, the way it does in a browser.
async function changed(node) {
  for (let above = node; above; above = above.parent) above.dispatchEvent(Object.defineProperty(new Event('change'), 'target', { value: node }));
  await settled();
}
function enter(name, value) {
  const node = field(name);
  node.value = value;
  return changed(node);
}
function pick(name, value) {
  const node = field(name, value);
  for (const other of all('dialog input')) if (other.name === name) other.checked = other === node;
  return changed(node);
}
const words = (selector) => all(selector).map(({ textContent }) => textContent);
const ticked = () => all('dialog [name="residents"]').filter(({ checked }) => checked).map(({ value }) => value);
const plan = () => words('dialog [aria-live="polite"]').join('');
const worlds = async (base) => (await base.must('GET', '/api/worlds')).worlds;

async function openForm() {
  await open('#/worlds');
  await press('開一個世界');
}

test('without a single resident all five kinds of world are there to see, and whoever is added on the way takes part', async (t) => {
  const base = await begin(t);
  await openForm();
  assert.equal(page.activeElement, field('template', 'harbor'));
  assert.deepEqual(all('dialog .pick')[0].querySelectorAll('strong').map(({ textContent }) => textContent), ['港口市集', '採購任務', '自由世界', '工具選擇', '比較與引用']);
  assert.equal(words('dialog .option-example').filter((text) => text.startsWith('例如：')).length, 5);
  assert.match(words('dialog .notice')[0], /還沒有居民。先加一位.*加一位居民/);
  await press('開這個世界');
  assert.match(words('dialog .field-error').join(''), /先按「加一位居民」/);

  await pick('template', 'procurement');
  await enter('name', '小滿的第一次採購');
  await press('加一位居民');
  await enter('name', '小滿');
  await press('加一位居民');
  const [resident] = (await base.must('GET', '/api/residents')).residents;
  assert.deepEqual([all('dialog').length, field('template', 'procurement').checked, field('name').value, ticked()], [1, true, '小滿的第一次採購', [resident.id]]);
  assert.match(plan(), /小滿各自到模擬商店採購.*做完就結束.*參加的是本人/);

  await press('開這個世界');
  const [world] = await worlds(base);
  assert.deepEqual([world.name, world.status, Boolean(world.research), globalThis.location.hash], ['小滿的第一次採購', 'running', false, `#/worlds/${world.id}`]);
  assert.deepEqual((await base.must('GET', `/api/worlds/${world.id}`)).people.map(({ resident_id: id }) => id), [resident.id]);
});

test('a configurable comparison keeps its own defaults and sends the edited list, citation and sharing settings', async (t) => {
  const base = await begin(t);
  await addResidents(base.ctx, 2);
  await openForm();
  await pick('template', 'tool_choice');
  assert.match(field('config.question').value, /逐字稿/);
  await pick('template', 'geo_eval');
  assert.match(field('config.question').value, /背包/);
  assert.doesNotMatch(field('name').value, /引用/);
  await enter('catalog.geo_eval.1.name', '藍鯨');
  await enter('config.discussion', '1');
  await enter('config.citation_mode', '1');
  await press('開這個世界');
  const [world] = await worlds(base);
  assert.equal(world.template, 'geo_eval');
  const { tasks } = await base.must('GET', '/api/worlds/' + world.id);
  const { packet: { view } } = await base.must('GET', '/api/tasks/' + tasks[0].id);
  assert.ok(view.options.some(({ name }) => name === '藍鯨'));
  assert.equal(view.sharing, 1);
  assert.equal(view.citation_required, 1);
});

test('the import preview shows the proposed choices and sources before any world is made', async (t) => {
  const base = await begin(t);
  const residents = await addResidents(base.ctx, 1);
  await open('#/tasks');
  await press('批次匯入');
  const catalog = [{ id: 'a', name: '海星', description: '用於野外調查', price: 0, source: '自然觀察手冊' }];
  await enter('design', JSON.stringify({ worlds: [{ name: '核對清單', template: 'geo_eval', residents, config: { catalog } }] }));
  await press('預覽匯入');
  const review = words('dialog').join('');
  for (const text of ['海星', '用於野外調查', '0 點', '自然觀察手冊']) assert.ok(review.includes(text), review);
  assert.doesNotMatch(review, /\[object Object\]|undefined/);
  assert.equal((await worlds(base)).length, 0);
  await press('返回修改');
  await press('取消');
});

test('market topics and individual products can be edited in the ordinary world creator', async (t) => {
  const base = await begin(t);
  await addResidents(base.ctx, 1);
  await openForm();
  await enter('config.price', 25);
  await enter('config.topics', '提議\n報價');
  await press('開這個世界');
  const read = async (template) => {
    const row = (await worlds(base)).find((world) => world.template === template);
    return (await base.store.get('worlds', { id: row.id })).config;
  };
  const market = await read('harbor');
  assert.equal(market.price, 25);
  assert.deepEqual(market.topics, ['提議', '報價']);
  await openForm();
  await pick('template', 'procurement');
  await enter('config.quote_ttl', 3);
  await press('新增選項');
  await enter('catalog.procurement.1.vendor', '南方');
  await enter('catalog.procurement.1.label', '船票');
  await enter('catalog.procurement.1.base', 17);
  await press('開這個世界');
  const shop = await read('procurement');
  assert.equal(shop.quote_ttl, 3);
  assert.equal(shop.catalog[0].base, 17);
  assert.equal(shop.catalog[0].label, '船票');
});

test('a whole list of people can be pasted on the way, and they are ticked at once', async (t) => {
  const base = await begin(t);
  await openForm();
  await press('貼上名單');
  await enter('text', '小滿：膽子小，但很努力\n老周：退休的帳房，花錢前先算一遍');
  await press('下一步：核對');
  await press('加入這 2 位');
  const { residents } = await base.must('GET', '/api/residents');
  assert.deepEqual(ticked().sort(), residents.map(({ id }) => id).sort());
  assert.match(plan(), /按下去就開始第一回合。(小滿、老周|老周、小滿)同時做決定.*總共 5 回合/);
});

test('the residents themselves take part, so that any connection can do their tasks, unless somebody asks for copies', async (t) => {
  const base = await begin(t);
  await addResidents(base.ctx, 3);
  await openForm();
  assert.match(plan(), /參加的是本人，學到的經過你同意會留下來/);
  await enter('max_rounds', 3);
  assert.match(plan(), /總共 3 回合/);
  await press('開這個世界');
  const secret = await base.key({ type: 'all' });
  assert.equal((await base.agent(secret, 'next')).body.world.name, (await worlds(base))[0].name);

  await openForm();
  await enter('condition', 'no_preferences');
  assert.match(plan(), /參加的是研究副本，本人不受影響/);
  await enter('name', '用副本');
  await press('開這個世界');
  assert.deepEqual((await worlds(base)).map(({ name, research }) => [name, research?.condition ?? null]).filter(([name]) => name === '用副本'), [['用副本', 'no_preferences']]);
});

test('a world that cannot start yet is kept, and the page says why', async (t) => {
  const base = await begin(t);
  await addResidents(base.ctx, 2);
  await openForm();
  await base.must('POST', '/api/aeon/pause', { reason: '吃個飯' });
  await press('開這個世界');
  const [world] = await worlds(base);
  assert.deepEqual([world.status, globalThis.location.hash], ['draft', `#/worlds/${world.id}`]);
  assert.match(words('.toast').join(''), /世界開好了，還沒開始：/);
});

test('before the record is downloaded somebody learns what is in it, and where the result for others is', async (t) => {
  const base = await begin(t);
  const { id } = await runningWorld(base, 2, { template: 'freeform', config: { setting: '一間山屋，兩個人。' } });
  await open(`#/worlds/${id}`);
  await press('更多');
  await press('匯出紀錄檔');
  const isAsked = () => asked.includes(`GET /worlds/${id}/export`);
  assert.match(words('dialog .overlay-body').join(''), /用來檢查和保存.*悄悄話.*只給某一位看的結果/);
  assert.deepEqual(all('dialog a').map(({ textContent, href }) => [textContent, href]), [['看結果', `#/worlds/${id}/report`]]);
  assert.equal(isAsked(), false);
  const before = page.handed;
  await press('下載');
  assert.deepEqual([isAsked(), page.handed - before, all('dialog').length], [true, 1, 0]);
});
